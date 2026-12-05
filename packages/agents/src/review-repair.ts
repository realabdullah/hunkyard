import { type FindingDraft, FindingValidationError, type ReviewSnapshot, redactSecrets, validateFindings } from "@hunkyard/domain";

export const repairResponseLimit = 4096;

const citationIssue = (snapshot: ReviewSnapshot, finding: FindingDraft, shown: ReadonlySet<string>) => {
	if (!shown.has(finding.file)) return "omitted-source";
	try {
		validateFindings(snapshot, [finding]);
		return undefined;
	} catch (error) {
		return error instanceof FindingValidationError ? error.rejection : "schema";
	}
};

const citedSourceLine = (snapshot: ReviewSnapshot, finding: FindingDraft) => {
	const change = snapshot.changes.find((entry) => (finding.side === "old" ? entry.oldPath : entry.newPath) === finding.file);
	const oid = finding.side === "old" ? change?.oldOid : change?.newOid;
	const line = snapshot.sources.find((source) => source.oid === oid)?.text?.split("\n")[finding.line - 1];
	// Long source lines are already in the prompt; repeating them would make the diagnostics unbounded.
	if (line && Buffer.byteLength(line) <= 1000) return line;
	return undefined;
};

const issueText = (snapshot: ReviewSnapshot, finding: FindingDraft, index: number, issue: string) => {
	const exactSourceLine = issue === "evidence-mismatch" ? citedSourceLine(snapshot, finding) : undefined;
	const detail = {
		finding: `findings[${index}]`,
		issue,
		file: finding.file,
		side: finding.side,
		line: finding.line,
		...(exactSourceLine ? { exactSourceLine } : {}),
	};
	return redactSecrets(JSON.stringify(detail));
};

/** Feedback stays within the original source grant; it never includes omitted files. */
export const citationRepairFeedback = (snapshot: ReviewSnapshot, findings: FindingDraft[], shown: ReadonlySet<string>): string => {
	const issues: string[] = [];
	for (const [index, finding] of findings.entries()) {
		const issue = citationIssue(snapshot, finding, shown);
		if (!issue) continue;
		const text = issueText(snapshot, finding, index, issue);
		if (Buffer.byteLength([...issues, text].join("\n")) > repairResponseLimit) break;
		issues.push(text);
		if (issues.length === 8) break;
	}
	return issues.join("\n");
};
