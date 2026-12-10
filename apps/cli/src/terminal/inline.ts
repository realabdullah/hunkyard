import { effectiveStatus } from "@hunkyard/core";
import type { DismissReason, Finding, FindingStatus, Interaction, ReviewSession } from "@hunkyard/domain";
import { type Ansi, createAnsi, shouldUseColor } from "./ansi";
import { extractDiffExcerpt, formatDiffExcerpt } from "./excerpt";

export const dismissReasonChoices: { key: string; id: DismissReason; label: string }[] = [
	{ key: "1", id: "false-positive", label: "Wrong" },
	{ key: "2", id: "preference", label: "Not our style" },
	{ key: "3", id: "accepted-risk", label: "Accepted risk" },
	{ key: "4", id: "duplicate", label: "Duplicate" },
	{ key: "5", id: "out-of-scope", label: "Out of scope" },
];

const dismissLabels = new Map(dismissReasonChoices.map((choice) => [choice.id, choice.label]));

export const orderFindings = (session: ReviewSession): Finding[] => {
	const fileOrder = new Map(session.snapshot.files.map((file, index) => [file, index]));
	return [...session.findings].sort((left, right) => {
		const leftOrder = fileOrder.get(left.file) ?? Number.MAX_SAFE_INTEGER;
		const rightOrder = fileOrder.get(right.file) ?? Number.MAX_SAFE_INTEGER;
		if (leftOrder !== rightOrder) return leftOrder - rightOrder;
		return left.file.localeCompare(right.file) || left.line - right.line;
	});
};

export const severityBadge = (severity: Finding["severity"], ansi: Ansi): string => {
	const tag = `[${severity.toUpperCase()}]`;
	if (severity === "critical") return ansi.badgeRed(tag);
	if (severity === "high" || severity === "major") return ansi.bold(ansi.red(tag));
	if (severity === "medium") return ansi.bold(ansi.yellow(tag));
	if (severity === "low" || severity === "minor") return ansi.cyan(tag);
	return ansi.dim(tag);
};

export const verifierBadge = (session: ReviewSession, finding: Finding, ansi: Ansi): string | null => {
	const hasVerifier = Boolean(
		session.plan?.agents.some((route) => route.id === "verifier") ?? session.orchestration?.agents.some((agent) => agent.id === "verifier"),
	);
	if (finding.verified === true) return ansi.green("[verified]");
	if (finding.verified === false || hasVerifier) return ansi.dim("[unverified]");
	return null;
};

export const latestTransitionOf = (interaction: Interaction | null | undefined, runId: string, findingId: string) =>
	[...(interaction?.transitions ?? [])].reverse().find((entry) => entry.runId === runId && entry.findingId === findingId);

export const dispositionBadge = (finding: Finding, interaction: Interaction | null | undefined, runId: string, ansi: Ansi): string | null => {
	const status: FindingStatus = interaction ? effectiveStatus(interaction, runId, finding) : finding.status;
	if (status === "open") return null;
	if (status === "accepted") return ansi.green("[accepted]");
	if (status === "fixed") return ansi.green("[fixed]");
	if (status === "dismissed") {
		const reason = latestTransitionOf(interaction, runId, finding.id)?.reason;
		const detail = reason ? `: ${dismissLabels.get(reason) ?? reason}` : "";
		return ansi.dim(`[dismissed${detail}]`);
	}
	if (status === "reintroduced") return ansi.red("[reintroduced]");
	return ansi.yellow(`[${status}]`);
};

const groupByFile = (session: ReviewSession) => {
	const groups: { file: string; findings: Finding[] }[] = [];
	const byFile = new Map<string, Finding[]>();
	for (const finding of orderFindings(session)) {
		const list = byFile.get(finding.file);
		if (list) {
			list.push(finding);
			continue;
		}
		const created = [finding];
		byFile.set(finding.file, created);
		groups.push({ file: finding.file, findings: created });
	}
	return groups;
};

const scopeLabel = (session: ReviewSession) => (session.snapshot.pullRequest ? `PR #${session.snapshot.pullRequest.number}` : session.snapshot.scope);

const renderFinding = (session: ReviewSession, finding: Finding, interaction: Interaction | null | undefined, ansi: Ansi): string => {
	const runId = session.runId ?? session.id;
	const location = `line ${finding.line}${finding.side === "old" ? " (old)" : ""}`;
	const agents = finding.attributions?.map((entry) => entry.agent).join(", ");
	const badges = [
		severityBadge(finding.severity, ansi),
		ansi.bold(location),
		verifierBadge(session, finding, ansi),
		dispositionBadge(finding, interaction, runId, ansi),
		agents ? ansi.dim(`(${agents})`) : null,
	]
		.filter(Boolean)
		.join(" ");
	const excerpt = extractDiffExcerpt(session.snapshot, finding);
	const codeLines = excerpt ? formatDiffExcerpt(excerpt, ansi) : [`  ${ansi.dim(`Evidence: ${finding.evidence}`)}`];
	return [
		`  ${badges}`,
		`  ${ansi.bold(finding.title)}`,
		...codeLines,
		`  ${finding.explanation}`,
		`  ${ansi.cyan("Fix:")} ${finding.recommendation}`,
	].join("\n");
};

export const renderInlineReview = ({
	session,
	interaction,
	ansi,
}: {
	session: ReviewSession;
	interaction?: Interaction | null | undefined;
	ansi?: Ansi | undefined;
}): string => {
	const style = ansi ?? createAnsi(shouldUseColor({ isTTY: process.stdout.isTTY }));
	const count = session.findings.length;
	const summaryCount = `${count} finding${count === 1 ? "" : "s"}`;
	const header = [
		style.bold(`Hunkyard ${session.status}`),
		summaryCount,
		scopeLabel(session),
		`${session.target.provider}/${session.target.model}`,
	].join(" · ");
	const lines: string[] = [header, style.dim(`Session: ${session.id}`)];
	if (session.error) lines.push(style.red(`Error: ${session.error}`));
	for (const omission of session.context?.omissions ?? []) lines.push(style.dim(`Omitted ${omission.path}: ${omission.reason}`));
	if (!count) {
		lines.push("", style.green("No findings."));
		return lines.join("\n");
	}
	for (const group of groupByFile(session)) {
		const groupLabel = `${group.findings.length} finding${group.findings.length === 1 ? "" : "s"}`;
		lines.push("", `${style.bold(style.cyan(group.file))} ${style.dim(`(${groupLabel})`)}`);
		for (const finding of group.findings) lines.push(renderFinding(session, finding, interaction, style));
	}
	lines.push("", style.dim(`Triage in terminal: hunkyard triage --session ${session.id}`));
	return lines.join("\n");
};
