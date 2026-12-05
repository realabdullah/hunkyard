import type { FindingDraft } from "./finding";
import { cachedChangedLines } from "./ranges";
import type { ReviewSnapshot } from "./snapshot";

export type OutputRejection = "schema" | "outside-changed-lines" | "evidence-mismatch" | "omitted-source";

export class FindingValidationError extends Error {
	constructor(
		readonly rejection: OutputRejection,
		message: string,
	) {
		super(message);
	}
}

const sourceChange = (snapshot: ReviewSnapshot, finding: FindingDraft) =>
	snapshot.changes.find((entry) => (finding.side === "old" ? entry.oldPath : entry.newPath) === finding.file);

export const matchingChangedEvidenceLines = (snapshot: ReviewSnapshot, finding: FindingDraft): number[] => {
	const evidence = finding.evidence.trim();
	if (!evidence) return [];
	const change = sourceChange(snapshot, finding);
	if (!change || change.binary) return [];
	const oid = finding.side === "old" ? change.oldOid : change.newOid;
	const lines = snapshot.sources.find((source) => source.oid === oid)?.text?.split("\n");
	if (!lines) return [];
	return [...(cachedChangedLines(snapshot).get(`${finding.side}:${finding.file}`) ?? [])].filter((line) =>
		lines[line - 1]?.trim().includes(evidence),
	);
};

const assertFinding = (snapshot: ReviewSnapshot, ranges: Map<string, Set<number>>, finding: FindingDraft) => {
	const changed = ranges.get(`${finding.side}:${finding.file}`);
	if (!changed?.has(finding.line))
		throw new FindingValidationError("outside-changed-lines", "Model output cites a file or line outside the frozen changed source.");
	const change = sourceChange(snapshot, finding);
	const sourceOid = finding.side === "old" ? change?.oldOid : change?.newOid;
	const text = snapshot.sources.find((entry) => entry.oid === sourceOid)?.text;
	if (!text || finding.line > text.split("\n").length || change?.binary)
		throw new FindingValidationError("outside-changed-lines", "Model output does not anchor to retained text source.");
	const lines = text.split("\n");
	const evidence = finding.evidence.trim();
	if (!evidence || !lines[finding.line - 1]?.trim().includes(evidence))
		throw new FindingValidationError("evidence-mismatch", "Model evidence is not an exact excerpt of its frozen source line.");
	if (!finding.citationCorrection) return;
	const matches = matchingChangedEvidenceLines(snapshot, finding);
	const reportedLine = finding.citationCorrection.reportedLine;
	if (
		reportedLine === finding.line ||
		!changed.has(reportedLine) ||
		lines[reportedLine - 1]?.trim().includes(evidence) ||
		matches.length !== 1 ||
		matches[0] !== finding.line
	)
		throw new FindingValidationError("evidence-mismatch", "Citation correction does not identify a unique exact changed source line.");
};

export const validateFindings = (snapshot: ReviewSnapshot, findings: FindingDraft[]): FindingDraft[] => {
	if (!findings.length) return findings;
	const ranges = cachedChangedLines(snapshot);
	for (const finding of findings) assertFinding(snapshot, ranges, finding);
	return findings;
};
