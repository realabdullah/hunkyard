import type { DismissReason, Finding, FindingStatus } from "@hunkyard/domain";
import { useCallback, useState } from "react";
import { dismissReasons, isSettled } from "./model/findings";
import type { ReviewModel } from "./model/review-model";
import type { SelectionState } from "./use-selection";

type Decide = (findingId: string, from: FindingStatus, to: FindingStatus, reason?: DismissReason) => Promise<boolean>;
type Undo = { finding: Finding; from: FindingStatus; to: FindingStatus };

const describe = (to: FindingStatus, reason?: DismissReason) => {
	if (to === "accepted") return "Accepted";
	if (to === "dismissed") return `Dismissed as ${dismissReasons.find((entry) => entry.id === reason)?.label.toLowerCase() ?? "not needed"}`;
	return "Reopened";
};

/** Accept, dismiss, reopen and undo for the finding in focus, moving on to the next open finding after each decision. */
export const useDecisions = (model: ReviewModel, selection: SelectionState, decide: Decide) => {
	const [dismissing, setDismissing] = useState(false);
	const [history, setHistory] = useState<Undo[]>([]);
	const [announcement, setAnnouncement] = useState("");
	const focused = selection.focused;

	const record = useCallback(
		async (finding: Finding, to: FindingStatus, reason?: DismissReason) => {
			const from = model.status(finding);
			setDismissing(false);
			if (!(await decide(finding.id, from, to, reason))) return;
			setHistory((entries) => [...entries.slice(-19), { finding, from, to }]);
			const left = model.left.decisions - (to === "open" ? -1 : 1);
			setAnnouncement(`${describe(to, reason)}: ${finding.title}. ${left} decision${left === 1 ? "" : "s"} left.`);
			if (to !== "open") selection.nextOpen();
		},
		[decide, model, selection],
	);

	const accept = useCallback(() => {
		if (focused) void record(focused, "accepted");
	}, [focused, record]);
	const dismiss = useCallback(
		(reason: DismissReason) => {
			if (focused) void record(focused, "dismissed", reason);
		},
		[focused, record],
	);
	const startDismiss = useCallback(() => {
		if (focused) setDismissing(true);
	}, [focused]);
	const reopen = useCallback(() => {
		if (focused && isSettled(model.status(focused))) void record(focused, "open");
	}, [focused, model, record]);

	/** Puts the last decision back, or reopens the finding in focus when there is nothing to undo. */
	const undo = useCallback(async () => {
		const last = history.at(-1);
		if (!last) return reopen();
		const current = model.status(last.finding);
		if (!(await decide(last.finding.id, current, last.from))) return;
		setHistory((entries) => entries.slice(0, -1));
		setAnnouncement(`Undone: ${last.finding.title} is ${last.from === "open" ? "open again" : last.from}.`);
		selection.focus(last.finding.id);
	}, [decide, history, model, reopen, selection]);

	return { dismissing, setDismissing, accept, dismiss, startDismiss, reopen, undo, announcement };
};
