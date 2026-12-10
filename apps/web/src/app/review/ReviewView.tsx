import type { DomainEvent, Interaction, ReviewSession } from "@hunkyard/domain";
import { useCallback, useMemo, useState } from "react";
import { DeleteDialog } from "../history/DeleteDialog";
import { ExportDialog } from "../history/ExportDialog";
import { scopeLabels } from "../start/scope";
import { isLive, sessionTitle } from "../workspace/session-text";
import { useWorkspace } from "../workspace/Workspace";
import { FindingsOverview } from "./FindingsOverview";
import { LensBody } from "./LensBody";
import { DecisionBar } from "./lens/DecisionBar";
import { Lens } from "./lens/Lens";
import { AtlasMap } from "./map/AtlasMap";
import { isSettled, runIdOf } from "./model/findings";
import { buildReviewModel } from "./model/review-model";
import { reviewActivity, runProgress } from "./model/run-progress";
import { PullRequestDialog } from "./PullRequestDialog";
import { RecaptureDialog } from "./RecaptureDialog";
import { ReviewHints, ReviewStatus } from "./ReviewStatus";
import styles from "./ReviewWorkspace.module.css";
import { useDecisions } from "./use-decisions";
import { canFix, useFix } from "./use-fix";
import { useLensWidth } from "./use-lens-width";
import { useNarrow } from "./use-narrow";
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

type ActiveDialog = "verdict" | "rerun" | "recapture" | "export" | "delete" | "pr" | null;

const ReviewDialogs = ({
	dialog,
	close,
	session,
	latest,
	runs,
	historical,
	interaction,
	model,
	readThrough,
	actions,
	onDeleted,
}: {
	dialog: ActiveDialog;
	close: () => void;
	session: ReviewSession;
	latest: ReviewSession;
	runs: ReviewSession[];
	historical: boolean;
	interaction: Interaction;
	model: ReturnType<typeof buildReviewModel>;
	readThrough: ReturnType<typeof useReadThrough>;
	actions: Omit<ReviewState, "review" | "value" | "events">;
	onDeleted: () => void;
}) => {
	if (!dialog) return null;
	const title = sessionTitle(session);
	if (dialog === "verdict") {
		const activeFindings = model.findings
			.map((finding) => ({ finding, status: model.status(finding) }))
			.filter(({ status }) => status !== "fixed" && status !== "dismissed" && status !== "stale");
		const pr = session.snapshot.pullRequest;
		const scope = pr ? `PR #${pr.number}` : scopeLabels[session.snapshot.scope].phrase;
		return (
			<VerdictDialog
				open
				close={close}
				files={model.route.map((stop) => ({ path: stop.path, rows: model.files.get(stop.path)?.rows ?? [] }))}
				findings={activeFindings}
				notes={readThrough.notes}
				scope={scope}
				unread={model.left.files}
				undecided={model.findings.filter((finding) => !isSettled(model.status(finding))).length}
				canSaveVerdict={!historical}
				finish={readThrough.finish}
			/>
		);
	}
	if (dialog === "rerun" || dialog === "recapture") {
		return (
			<RecaptureDialog
				recapture={dialog === "recapture"}
				session={session}
				scope={scopeLabels[session.snapshot.scope].phrase}
				close={close}
				rerun={actions.rerun}
			/>
		);
	}
	if (dialog === "export") return <ExportDialog sessionId={latest.id} title={title} onClose={close} />;
	if (dialog === "delete") {
		return (
			<DeleteDialog sessionId={latest.id} revision={latest.revision} title={title} runCount={runs.length} onClose={close} onDeleted={onDeleted} />
		);
	}
	return (
		<PullRequestDialog
			session={session}
			latest={latest}
			historical={historical}
			interaction={interaction}
			statusOf={model.status}
			onClose={close}
			onChanged={actions.reload}
		/>
	);
};

const lensGridStyle = (narrow: boolean, open: boolean, width: number | null) =>
	!narrow && open && width ? { gridTemplateColumns: `minmax(0, 1fr) 8px ${width}px` } : undefined;

const LensResizer = ({ lensWidth }: { lensWidth: ReturnType<typeof useLensWidth> }) => (
	<hr
		aria-orientation="vertical"
		aria-label="Resize code panel"
		aria-valuemin={lensWidth.min}
		aria-valuemax={lensWidth.max}
		aria-valuenow={lensWidth.width ?? 640}
		tabIndex={0}
		className={styles.resizer}
		data-dragging={lensWidth.dragging || undefined}
		title="Drag to resize, or double-click to reset"
		onDoubleClick={lensWidth.reset}
		{...lensWidth.handlers}
	/>
);

const countHandoff = (model: ReturnType<typeof buildReviewModel>, notes: number) =>
	model.findings.filter((finding) => model.status(finding) === "accepted").length + notes;

const showsMinimap = (narrow: boolean, nodes: number) => !narrow && nodes >= 12;

/** The Atlas review: the map of the change with the lens docked beside it, holding the code, the fix and the discussion. */
export const ReviewView = ({ session, runs, historical, interaction, events, actions }: ReviewViewProps) => {
	const { go, reload: reloadWorkspace } = useWorkspace();
	const model = useMemo(() => buildReviewModel(session, interaction), [session, interaction]);
	const selection = useSelection(model);
	const decisions = useDecisions(model, selection, actions.decide);
	const [showTrace, setShowTrace] = useState(false);
	const [talking, setTalking] = useState<"finding" | "review" | null>(null);
	const [dialog, setDialog] = useState<ActiveDialog>(null);
	const lensWidth = useLensWidth();
	const narrow = useNarrow();
	const live = isLive(session.status);
	const locked = lockedBy(live, historical);
	const file = selection.current;
	const focused = selection.focused;
	const runId = runIdOf(session);
	const progress = useMemo(() => runProgress(events, runId, session.plan?.agents.map((route) => route.id) ?? []), [events, runId, session.plan]);
	const activity = useMemo(() => reviewActivity(events, runId, session), [events, runId, session]);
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
		rerunSame: () => setDialog("rerun"),
		recapture: () => setDialog("recapture"),
		exportReview: () => setDialog("export"),
		deleteReview: () => setDialog("delete"),
		openPullRequest: session.snapshot.pullRequest ? () => setDialog("pr") : undefined,
	});
	const latest = runs[runs.length - 1] ?? session;
	const lensOpen = selection.lens && file !== null;
	const liveRun = live ? { reviewers: progress.reviewers, candidates: model.candidates } : null;
	const handoffCount = countHandoff(model, readThrough.notes.length);
	const hasMinimap = showsMinimap(narrow, model.layout.nodes.length);

	return (
		<div className={styles.workspace} data-lens={lensOpen || undefined} style={lensGridStyle(narrow, lensOpen, lensWidth.width)}>
			<div className={styles.mapPane}>
				<AtlasMap model={model} selection={selection} run={liveRun} />
				<div className={styles.statusCard}>
					<ReviewStatus
						session={session}
						runs={runs}
						historical={historical}
						model={model}
						progress={progress}
						activity={activity}
						comparisons={interaction.comparisons}
						busy={actions.busy}
						chooseRun={actions.chooseRun}
						runMenu={runMenu}
						cancel={() => void actions.cancel()}
						handOff={() => setDialog("verdict")}
						handoffCount={handoffCount}
					>
						<FindingsOverview model={model} selection={selection} />
					</ReviewStatus>
				</div>
				<ReviewHints hasMinimap={hasMinimap} />
			</div>
			{lensOpen && file && (
				<>
					<LensResizer lensWidth={lensWidth} />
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
				</>
			)}
			<ReviewDialogs
				dialog={dialog}
				close={() => setDialog(null)}
				session={session}
				latest={latest}
				runs={runs}
				historical={historical}
				interaction={interaction}
				model={model}
				readThrough={readThrough}
				actions={actions}
				onDeleted={() => {
					setDialog(null);
					go({ kind: "history" });
					void reloadWorkspace();
				}}
			/>
			<p className="visually-hidden" role="status">
				{decisions.announcement}
			</p>
		</div>
	);
};
