import type { FindingDraft, ReviewSession } from "@hunkyard/domain";

export const citesOmittedSource = (session: ReviewSession, finding: FindingDraft) => {
	if (!session.context?.entries) return false;
	const files = session.context.files;
	return !session.snapshot.changes.some(
		(change) => (finding.side === "old" ? change.oldPath : change.newPath) === finding.file && files.includes(change.newPath ?? change.oldPath ?? ""),
	);
};
