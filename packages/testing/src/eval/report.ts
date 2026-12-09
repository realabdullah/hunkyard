import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type CaseResult, type EvalSummary, summarize, summarizeBy } from "./scoring";

export type EvalReport = {
	version: 1;
	createdAt: string;
	provider: string;
	model: string;
	judge: string | null;
	manifestHash: string;
	selection: string;
	results: CaseResult[];
};

const percent = (value: number | null) => (value === null ? "–" : `${Math.round(value * 100)}%`);
const decimal = (value: number | null, digits = 2) => (value === null ? "–" : value.toFixed(digits));
const whole = (value: number | null) => (value === null ? "–" : Math.round(value).toLocaleString("en-US"));

const header =
	"| Group | Bug | Clean | Failed | Recall (location) | Recall (judged) | Precision | Comments / clean | Tokens / case | Tokens / 100 lines | Cost USD | Wall s / case |";
const divider = "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |";
const row = (group: string, summary: EvalSummary) =>
	`| ${group} | ${summary.bugCases} | ${summary.cleanCases} | ${summary.failed} | ${percent(summary.locationRecall)} | ${percent(summary.judgedRecall)} | ${percent(summary.precision)} | ${decimal(summary.commentsPerCleanChange)} | ${whole(summary.tokensPerCase)} | ${whole(summary.tokensPer100Lines)} | ${summary.costComplete ? decimal(summary.costUsd) : "n/a"} | ${decimal(summary.wallMsPerCase === null ? null : summary.wallMsPerCase / 1000, 1)} |`;

export const evalMarkdown = (report: EvalReport) => {
	const byProfile = summarizeBy(report.results, (result) => result.profile);
	const byLanguage = summarizeBy(report.results, (result) => `${result.profile} · ${result.language}`);
	const failures = report.results.filter((result) => result.error);
	return [
		`# Review eval — ${report.provider} ${report.model}`,
		"",
		`${report.createdAt} · manifest \`${report.manifestHash.slice(0, 12)}\` · ${report.selection} · judge: ${report.judge ?? "none (location only)"}`,
		"",
		"Recall (location): bug cases with a finding on the bug's file within its line window ±3. Recall (judged): the rubric judge also says the explanation names the defect. Precision: located (and, with a judge, confirmed) findings over all findings on bug cases, so findings about other real problems count against it. Cost is n/a where usage is not priced (CLI subscriptions, local models).",
		"",
		"## By profile",
		"",
		header,
		divider,
		row("all", summarize(report.results)),
		...byProfile.map(({ group, ...summary }) => row(group, summary)),
		"",
		"## By profile and language",
		"",
		header,
		divider,
		...byLanguage.map(({ group, ...summary }) => row(group, summary)),
		"",
		...(failures.length ? ["## Errors", "", ...failures.map((result) => `- ${result.caseId} (${result.profile}): ${result.error}`), ""] : []),
	].join("\n");
};

export const saveEvalReport = async (directory: string, report: EvalReport) => {
	await mkdir(directory, { recursive: true });
	await writeFile(join(directory, "results.json"), `${JSON.stringify(report, null, "\t")}\n`);
	await writeFile(join(directory, "summary.md"), evalMarkdown(report));
	return directory;
};

const deltaPercent = (before: number | null, after: number | null) => {
	if (before === null || after === null) return "–";
	const diff = Math.round((after - before) * 100);
	return `${diff > 0 ? "+" : ""}${diff}pp`;
};

const deltaDecimal = (before: number | null, after: number | null, digits = 2) => {
	if (before === null || after === null) return "–";
	const diff = after - before;
	return `${diff > 0 ? "+" : ""}${diff.toFixed(digits)}`;
};

const compareRow = (group: string, before: EvalSummary | undefined, after: EvalSummary | undefined) => {
	const b = before ?? summarize([]);
	const a = after ?? summarize([]);
	return `| ${group} | ${percent(b.locationRecall)} → ${percent(a.locationRecall)} (${deltaPercent(b.locationRecall, a.locationRecall)}) | ${percent(b.judgedRecall)} → ${percent(a.judgedRecall)} (${deltaPercent(b.judgedRecall, a.judgedRecall)}) | ${percent(b.precision)} → ${percent(a.precision)} (${deltaPercent(b.precision, a.precision)}) | ${decimal(b.commentsPerCleanChange)} → ${decimal(a.commentsPerCleanChange)} (${deltaDecimal(b.commentsPerCleanChange, a.commentsPerCleanChange)}) | ${whole(b.tokensPer100Lines)} → ${whole(a.tokensPer100Lines)} |`;
};

export const compareEvalReports = (baseline: EvalReport, candidate: EvalReport) => {
	const beforeByLang = new Map(summarizeBy(baseline.results, (r) => `${r.profile} · ${r.language}`).map((entry) => [entry.group, entry]));
	const afterByLang = new Map(summarizeBy(candidate.results, (r) => `${r.profile} · ${r.language}`).map((entry) => [entry.group, entry]));
	const groups = [...new Set([...beforeByLang.keys(), ...afterByLang.keys()])].sort((a, b) => a.localeCompare(b));
	return [
		`# Eval comparison — ${baseline.provider} ${baseline.model} → ${candidate.provider} ${candidate.model}`,
		"",
		"| Group | Recall (loc) | Recall (judged) | Precision | Comments / clean | Tokens / 100 lines |",
		"| --- | ---: | ---: | ---: | ---: | ---: |",
		compareRow("all", summarize(baseline.results), summarize(candidate.results)),
		...groups.map((group) => compareRow(group, beforeByLang.get(group), afterByLang.get(group))),
		"",
	].join("\n");
};
