import { useHotkeys } from "../keys/use-hotkeys";
import type { useDecisions } from "./use-decisions";
import type { FixState } from "./use-fix";
import type { SelectionState } from "./use-selection";

type ReviewKeys = {
	selection: SelectionState;
	decisions: ReturnType<typeof useDecisions>;
	fix: FixState;
	locked: "live" | "historical" | null;
	talking: "finding" | "review" | null;
	toggleRead: () => void;
	comment: () => void;
	discuss: () => void;
	showTrace: () => void;
	closeTalk: () => void;
	finish: () => void;
};

/** The keys that take the open fix a step on: Y approves what is shown, ⌘↵ writes the approved fix. */
const fixStepKeys = (fix: FixState) => {
	if (fix.step === "preview" && fix.effects) return { approve: fix.approve };
	if (fix.step === "approved") return { apply: fix.apply };
	return {};
};

/** The review's keys. While a fix is open it takes Y, ⌘↵ and Esc; decisions wait while a run is live or the run is older. */
export const useReviewKeys = (keys: ReviewKeys) => {
	const { selection, decisions, fix, locked, talking } = keys;
	const fixing = fix.open && !locked;
	const decide = locked || fixing ? {} : { accept: decisions.accept, dismiss: decisions.startDismiss, undo: () => void decisions.undo() };
	const edit = locked === "historical" ? {} : { markRead: keys.toggleRead, comment: keys.comment };
	const closeTalk = talking ? keys.closeTalk : undefined;
	useHotkeys({
		nextFinding: () => selection.stepFinding(1),
		previousFinding: () => selection.stepFinding(-1),
		nextUndecided: () => selection.nextOpen(),
		nextFile: () => selection.stepFile(1),
		previousFile: () => selection.stepFile(-1),
		...decide,
		...edit,
		...(fixing ? fixStepKeys(fix) : {}),
		fix: locked ? undefined : fix.start,
		verdict: locked ? undefined : keys.finish,
		close: fixing ? fix.close : closeTalk,
		trace: keys.showTrace,
		discuss: keys.discuss,
		lens: selection.toggleLens,
	});
};
