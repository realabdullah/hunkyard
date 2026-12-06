import type { Interaction, ReviewSession } from "@hunkyard/domain";
import { useCallback, useMemo, useState } from "react";
import { useHotkeys } from "../keys/use-hotkeys";
import { isLive } from "../workspace/session-text";
import { DecisionBar } from "./lens/DecisionBar";
import { Lens } from "./lens/Lens";
import { AtlasMap } from "./map/AtlasMap";
import { buildReviewModel } from "./model/review-model";
import { ReviewHints, ReviewStatus } from "./ReviewStatus";
import styles from "./ReviewWorkspace.module.css";
import { useDecisions } from "./use-decisions";
import type { useReview } from "./use-review";
import { useSelection } from "./use-selection";

type ReviewViewProps = { session: ReviewSession; interaction: Interaction; actions: Omit<ReturnType<typeof useReview>, "review" | "reload"> };

/** The Atlas review: the map of the change with the lens docked beside it. */
export const ReviewView = ({ session, interaction, actions }: ReviewViewProps) => {
	const model = useMemo(() => buildReviewModel(session, interaction), [session, interaction]);
	const selection = useSelection(model);
	const decisions = useDecisions(model, selection, actions.decide);
	const [showTrace, setShowTrace] = useState(false);
	const live = isLive(session.status);
	const file = selection.current;
	const focused = selection.focused;
	const lensOpen = selection.lens && file !== null;

	const toggleRead = useCallback(() => {
		if (!file) return;
		const path = file.stop.path;
		const read = !model.read.has(path);
		void actions.markRead(path, read).then((saved) => {
			if (saved && read) selection.stepFile(1);
		});
	}, [actions, file, model, selection]);

	useHotkeys({
		nextFinding: () => selection.stepFinding(1),
		previousFinding: () => selection.stepFinding(-1),
		nextUndecided: () => selection.nextOpen(),
		nextFile: () => selection.stepFile(1),
		previousFile: () => selection.stepFile(-1),
		accept: live ? undefined : decisions.accept,
		dismiss: live ? undefined : decisions.startDismiss,
		undo: live ? undefined : () => void decisions.undo(),
		trace: () => setShowTrace((open) => !open),
		markRead: toggleRead,
		lens: selection.toggleLens,
	});

	return (
		<div className={styles.workspace} data-lens={lensOpen || undefined}>
			<div className={styles.mapPane}>
				<AtlasMap model={model} selection={selection} />
				<div className={styles.statusCard}>
					<ReviewStatus session={session} model={model} />
				</div>
				<ReviewHints />
			</div>
			{lensOpen && file && (
				<Lens
					session={session}
					interaction={interaction}
					model={model}
					file={file}
					focusedId={focused?.id ?? null}
					showTrace={showTrace}
					busy={actions.busy}
					focus={selection.focus}
					toggleTrace={() => setShowTrace((open) => !open)}
					toggleRead={toggleRead}
					closeLens={selection.toggleLens}
					decision={
						<DecisionBar
							finding={focused}
							status={focused ? model.status(focused) : null}
							live={live}
							busy={actions.busy}
							dismissing={decisions.dismissing}
							setDismissing={decisions.setDismissing}
							accept={decisions.accept}
							dismiss={decisions.dismiss}
							reopen={decisions.reopen}
						/>
					}
				/>
			)}
			<p className="visually-hidden" role="status">
				{decisions.announcement}
			</p>
		</div>
	);
};
