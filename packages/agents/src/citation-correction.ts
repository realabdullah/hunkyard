import { type FindingDraft, FindingValidationError, matchingChangedEvidenceLines, type ReviewSnapshot, validateFindings } from "@hunkyard/domain";

const hasEvidenceMismatch = (snapshot: ReviewSnapshot, finding: FindingDraft) => {
	try {
		validateFindings(snapshot, [finding]);
		return false;
	} catch (error) {
		return error instanceof FindingValidationError && error.rejection === "evidence-mismatch";
	}
};

/** Correct only coordinate drift within shown changed source; never guess or rewrite evidence. */
export const correctCitations = (snapshot: ReviewSnapshot, findings: FindingDraft[], shown: ReadonlySet<string>): FindingDraft[] =>
	findings.map(({ citationCorrection: _untrustedCorrection, ...finding }) => {
		if (!shown.has(finding.file) || !hasEvidenceMismatch(snapshot, finding)) return finding;
		const matches = matchingChangedEvidenceLines(snapshot, finding);
		const line = matches.length === 1 ? matches[0] : undefined;
		if (line === undefined) return finding;
		return { ...finding, line, citationCorrection: { reportedLine: finding.line, method: "unique-exact-changed-line" } };
	});
