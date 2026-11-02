import {
  type FindingDraft,
  FindingValidationError,
  type ReviewSnapshot,
  redactSecrets,
  validateFindings,
} from '@hunkyard/domain';

export const repairResponseLimit = 4096;

/** Feedback stays within the original source grant; it never includes omitted files. */
export const citationRepairFeedback = (
  snapshot: ReviewSnapshot,
  findings: FindingDraft[],
  shown: Set<string | null>,
): string => {
  const issues: string[] = [];
  for (const [index, finding] of findings.entries()) {
    let issue: string;
    try {
      if (!shown.has(finding.file)) issue = 'omitted-source';
      else {
        validateFindings(snapshot, [finding]);
        continue;
      }
    } catch (error) {
      issue = error instanceof FindingValidationError ? error.rejection : 'schema';
    }
    const detail: Record<string, unknown> = {
      finding: `findings[${index}]`,
      issue,
      file: finding.file,
      side: finding.side,
      line: finding.line,
    };
    if (issue === 'evidence-mismatch') {
      const change = snapshot.changes.find(
        (entry) => (finding.side === 'old' ? entry.oldPath : entry.newPath) === finding.file,
      );
      const oid = finding.side === 'old' ? change?.oldOid : change?.newOid;
      const line = snapshot.sources.find((source) => source.oid === oid)?.text?.split('\n')[
        finding.line - 1
      ];
      // Long source lines are already in the prompt. Avoid unbounded repair diagnostics.
      if (line && Buffer.byteLength(line) <= 1000) detail.exactSourceLine = line;
    }
    const text = redactSecrets(JSON.stringify(detail));
    if (Buffer.byteLength([...issues, text].join('\n')) > repairResponseLimit) break;
    issues.push(text);
    if (issues.length === 8) break;
  }
  return issues.join('\n');
};
