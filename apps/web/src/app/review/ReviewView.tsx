import type { DomainEvent, Interaction, ReviewSession } from "@hunkyard/domain";
import { useCallback, useMemo, useState } from "react";
import { scopeLabels } from "../start/scope";
import { isLive } from "../workspace/session-text";
import { LensBody } from "./LensBody";
import { DecisionBar } from "./lens/DecisionBar";
import { Lens } from "./lens/Lens";
import { AtlasMap } from "./map/AtlasMap";
import { isSettled, runIdOf } from "./model/findings";
import { buildReviewModel } from "./model/review-model";
import { runProgress } from "./model/run-progress";
import { RecaptureDialog } from "./RecaptureDialog";
import { ReviewHints, ReviewStatus } from "./ReviewStatus";
import styles from "./ReviewWorkspace.module.css";
import { useDecisions } from "./use-decisions";
import { canFix, useFix } from "./use-fix";
import { useReadThrough } from "./use-read-through";
import type { ReviewState } from "./use-review";
import { useReviewCommands } from "./use-review-commands";
import { useReviewKeys } from "./use-review-keys";
import { useSelection } from "./use-selection";
import { useThread } from "./use-thread";
import { VerdictDialog } from "./VerdictDialog";

/** Why decisions are closed, if they are: a run still in progress, or an older run kept as it was. */
const lockedBy = (live: boolean, historical: boolean) => {
	if (live) return "live";
	if (historical) return "historical";
	return null;
};

type ReviewViewProps = {
	session: ReviewSession;
	runs: ReviewSession[];
	historical: boolean;
	interaction: Interaction;
	events: DomainEvent[];
	actions: Omit<ReviewState, "review" | "value" | "events">;
};

/** The Atlas review: the map of the change with the lens docked beside it, holding the code, the fix and the discussion. */
export const ReviewView = ({ session, runs, historical, interaction, events, actions }: ReviewViewProps) => {
	const model = useMemo(() => buildReviewModel(session, interaction), [session, interaction]);
	const selection = useSelection(model);
	const decisions = useDecisions(model, selection, actions.decide);
	const [showTrace, setShowTrace] = useState(false);
	const [talking, setTalking] = useState<"finding" | "review" | null>(null);
	const [dialog, setDialog] = useState<"verdict" | "recapture" | null>(null);
	const live = isLive(session.status);
	const locked = lockedBy(live, historical);
	const file = selection.current;
	const focused = selection.focused;
	const runId = runIdOf(session);
	const progress = useMemo(() => runProgress(events, runId, session.plan?.agents.map((route) => route.id) ?? []), [events, runId, session.plan]);
	const fix = useFix({ session, interaction, finding: locked ? null : focused, status: model.status, actions });
	const thread = useThread({
		sessionId: session.id,
		runId,
		findingId: talking === "review" ? null : (focused?.id ?? null),
		interaction,
		reload: actions.reload,
	});
	const readThrough = useReadThrough({ session, interaction, path: file?.stop.path ?? null, editable: !historical, save: actions.readThrough });

	const toggleRead = useCallback(() => {
		if (!file) return;
		const path = file.stop.path;
		const read = !model.read.has(path);
		void actions
			.readThrough({ action: "review", snapshotId: session.snapshot.id, path, reviewed: read }, "Couldn’t mark the file read")
			.then((saved) => {
				if (saved && read) selection.stepFile(1);
			});
	}, [actions, file, model, selection, session.snapshot.id]);

	const comment = useCallback(() => {
		readThrough.compose?.(focused ? { side: focused.side, line: focused.line } : { side: "new", line: null });
	}, [focused, readThrough]);
	const discuss = useCallback(() => setTalking((current) => (current === "finding" ? null : "finding")), []);
	const discussReview = useCallback(() => {
		setTalking("review");
		if (!selection.lens) selection.toggleLens();
	}, [selection]);

	useReviewKeys({
		selection,
		decisions,
		fix,
		locked,
		toggleRead,
		comment,
		discuss,
		showTrace: () => setShowTrace((open) => !open),
		closeTalk: () => setTalking(null),
		talking,
		finish: () => setDialog("verdict"),
	});
	const runMenu = useReviewCommands({
		session,
		runs,
		live,
		historical,
		busy: actions.busy,
		actions,
		discussReview,
		finish: () => setDialog("verdict"),
		recapture: () => setDialog("recapture"),
	});

	const lensOpen = selection.lens && file !== null;
	const accepted = model.findings.filter((finding) => model.status(finding) === "accepted");
	const liveRun = live ? { reviewers: progress.reviewers, candidates: model.candidates } : null;

	return (
		<div className={styles.workspace} data-lens={lensOpen || undefined}>
			<div className={styles.mapPane}>
				<AtlasMap model={model} selection={selection} run={liveRun} />
				<div className={styles.statusCard}>
					<ReviewStatus
						session={session}
						runs={runs}
						historical={historical}
						model={model}
						progress={progress}
						comparisons={interaction.comparisons}
						busy={actions.busy}
						chooseRun={actions.chooseRun}
						runMenu={runMenu}
						cancel={() => void actions.cancel()}
					/>
				</div>
				<ReviewHints />
			</div>
			{lensOpen && file && (
				<Lens
					file={file}
					read={model.read.has(file.stop.path)}
					busy={actions.busy}
					toggleRead={historical ? null : toggleRead}
					addNote={readThrough.compose && comment}
					closeLens={selection.toggleLens}
					decision={
						<DecisionBar
							finding={focused}
							status={focused ? model.status(focused) : null}
							locked={locked}
							busy={actions.busy}
							fix={fix}
							fixable={Boolean(focused && canFix(session, focused.file))}
							dismissing={decisions.dismissing}
							setDismissing={decisions.setDismissing}
							accept={decisions.accept}
							dismiss={decisions.dismiss}
							reopen={decisions.reopen}
							discuss={discuss}
						/>
					}
				>
					<LensBody
						session={session}
						interaction={interaction}
						model={model}
						file={file}
						focused={focused}
						showTrace={showTrace}
						focus={selection.focus}
						toggleTrace={() => setShowTrace((open) => !open)}
						notes={readThrough.onFile}
						fix={fix}
						thread={thread}
						talking={talking}
						stopTalking={() => setTalking(null)}
					/>
				</Lens>
			)}
			{dialog === "verdict" && (
				<VerdictDialog
					open
					close={() => setDialog(null)}
					input={{
						files: model.route.map((stop) => ({ path: stop.path, rows: model.files.get(stop.path)?.rows ?? [] })),
						notes: readThrough.notes,
						accepted,
					}}
					unread={model.left.files}
					undecided={model.findings.filter((finding) => !isSettled(model.status(finding))).length}
					finish={readThrough.finish}
				/>
			)}
			{dialog === "recapture" && (
				<RecaptureDialog close={() => setDialog(null)} scope={scopeLabels[session.snapshot.scope].phrase} rerun={actions.rerun} />
			)}
			<p className="visually-hidden" role="status">
				{decisions.announcement}
			</p>
		</div>
	);
};
