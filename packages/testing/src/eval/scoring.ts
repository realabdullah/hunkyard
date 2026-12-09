import type { BugCase, EvalCase, EvalLanguage } from "./manifest";

export type EvalFinding = { file: string; line: number; side: "old" | "new"; title: string; explanation: string };
export type JudgeVerdict = "match" | "partial" | "miss";

export type CaseResult = {
	caseId: string;
	kind: EvalCase["kind"];
	language: EvalLanguage;
	profile: string;
	status: "completed" | "failed" | "cancelled" | "queued" | "running";
	findings: EvalFinding[];
	/** Index into `findings` of each finding at the bug's file and line window. */
	locationHits: number[];
	/** Judge verdicts for `locationHits`, in the same order; empty when no judge ran. */
	verdicts: JudgeVerdict[];
	changedLines: number;
	inputTokens: number;
	outputTokens: number;
	costUsd: number;
	costComplete: boolean;
	wallMs: number;
	error?: string | undefined;
};

/** Lines a finding may sit outside the recorded window and still count; reviewers often cite the call or guard next to the defect. */
export const lineTolerance = 3;

export const isAtBug = (finding: EvalFinding, bug: BugCase["bug"], tolerance = lineTolerance) =>
	finding.side === "new" && finding.file === bug.file && finding.line >= bug.startLine - tolerance && finding.line <= bug.endLine + tolerance;

export const locationHits = (findings: EvalFinding[], item: EvalCase) => {
	if (item.kind === "clean") return [];
	return findings.flatMap((finding, index) => (isAtBug(finding, item.bug) ? [index] : []));
};

/** A located finding counts when no judge ran, or when the judge says its explanation names the defect. */
const confirmedHits = (result: CaseResult) =>
	result.verdicts.length ? result.verdicts.filter((verdict) => verdict === "match").length : result.locationHits.length;

const ratio = (part: number, whole: number) => (whole ? part / whole : null);
const sum = (results: CaseResult[], pick: (result: CaseResult) => number) => results.reduce((total, result) => total + pick(result), 0);

export const summarize = (results: CaseResult[]) => {
	const completed = results.filter((result) => result.status === "completed");
	const bugs = completed.filter((result) => result.kind === "bug");
	const clean = completed.filter((result) => result.kind === "clean");
	const judged = bugs.filter((result) => result.verdicts.length || !result.locationHits.length);
	const tokens = sum(completed, (result) => result.inputTokens + result.outputTokens);
	const changedLines = sum(completed, (result) => result.changedLines);
	return {
		cases: results.length,
		failed: results.length - completed.length,
		bugCases: bugs.length,
		cleanCases: clean.length,
		locationRecall: ratio(bugs.filter((result) => result.locationHits.length).length, bugs.length),
		judgedRecall: judged.length === bugs.length ? ratio(bugs.filter((result) => confirmedHits(result) > 0).length, bugs.length) : null,
		precision: ratio(
			sum(bugs, confirmedHits),
			sum(bugs, (result) => result.findings.length),
		),
		commentsPerCleanChange: ratio(
			sum(clean, (result) => result.findings.length),
			clean.length,
		),
		tokensPerCase: ratio(tokens, completed.length),
		tokensPer100Lines: ratio(tokens * 100, changedLines),
		costUsd: sum(completed, (result) => result.costUsd),
		costComplete: completed.every((result) => result.costComplete),
		wallMsPerCase: ratio(
			sum(completed, (result) => result.wallMs),
			completed.length,
		),
	};
};
export type EvalSummary = ReturnType<typeof summarize>;

export const groupBy = <T>(items: T[], key: (item: T) => string) => {
	const groups = new Map<string, T[]>();
	for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
	return groups;
};

export const summarizeBy = (results: CaseResult[], key: (result: CaseResult) => string) => {
	const groups = groupBy(results, key);
	return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([group, items]) => ({ group, ...summarize(items) }));
};
