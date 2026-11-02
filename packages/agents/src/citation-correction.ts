import {
  type FindingDraft,
  FindingValidationError,
  matchingChangedEvidenceLines,
  type ReviewSnapshot,
  validateFindings,
} from '@hunkyard/domain';

/** Correct only coordinate drift within shown changed source; never guess or rewrite evidence. */
export const correctCitations = (
  snapshot: ReviewSnapshot,
  findings: FindingDraft[],
  shown: ReadonlySet<string | null>,
): FindingDraft[] =>
  findings.map(({ citationCorrection: _untrustedCorrection, ...finding }) => {
    if (!shown.has(finding.file)) return finding;
    try {
      validateFindings(snapshot, [finding]);
      return finding;
    } catch (error) {
      if (!(error instanceof FindingValidationError) || error.rejection !== 'evidence-mismatch')
        return finding;
    }
    const matches = matchingChangedEvidenceLines(snapshot, finding);
    const line = matches.length === 1 ? matches[0] : undefined;
    if (line === undefined) return finding;
    return {
      ...finding,
      line,
      citationCorrection: {
        reportedLine: finding.line,
        method: 'unique-exact-changed-line' as const,
      },
    };
  });
