import { effectiveStatus } from "@hunkyard/core";
import type { Finding, FindingStatus, Interaction, ReviewSession } from "@hunkyard/domain";
import { type Ansi, terminalControl, truncateAnsi } from "./ansi";
import { extractDiffExcerpt, formatDiffExcerpt } from "./excerpt";
import { dismissReasonChoices, dispositionBadge, severityBadge, verifierBadge } from "./inline";

export type TuiMode = "normal" | "dismiss" | "handoff";

export type TuiOutputStream = NodeJS.WritableStream & {
	isTTY?: boolean;
	columns?: number;
	rows?: number;
};

const wrapLine = (line: string, width: number): string[] => {
	if (line.length <= width) return [line];
	const out: string[] = [];
	let current = "";
	for (const word of line.split(" ")) {
		if (!current) current = word;
		else if (current.length + 1 + word.length <= width) current = `${current} ${word}`;
		else {
			out.push(current);
			current = word;
		}
	}
	if (current) out.push(current);
	return out.length ? out : [""];
};

const wrapText = (text: string, width: number, prefix = ""): string[] => {
	const innerWidth = Math.max(20, width - prefix.length);
	return text.split("\n").flatMap((raw) => wrapLine(raw, innerWidth).map((part) => `${prefix}${part}`));
};

const countStatuses = (findings: Finding[], interaction: Interaction, runId: string) => {
	let open = 0;
	let accepted = 0;
	let dismissed = 0;
	let fixed = 0;
	for (const finding of findings) {
		const status: FindingStatus = effectiveStatus(interaction, runId, finding);
		if (status === "accepted") accepted += 1;
		else if (status === "dismissed") dismissed += 1;
		else if (status === "fixed") fixed += 1;
		else open += 1;
	}
	return { open, accepted, dismissed, fixed };
};

export const formatTriageSummary = (session: ReviewSession, interaction: Interaction): string => {
	const counts = countStatuses(session.findings, interaction, session.runId ?? session.id);
	return `Session ${session.id} — ${counts.accepted} accepted, ${counts.dismissed} dismissed, ${counts.fixed} fixed, ${counts.open} open`;
};

const renderHeader = (session: ReviewSession, interaction: Interaction, ansi: Ansi, width: number) => {
	const counts = countStatuses(session.findings, interaction, session.runId ?? session.id);
	const scope = session.snapshot.pullRequest ? `PR #${session.snapshot.pullRequest.number}` : session.snapshot.scope;
	const left = `${ansi.bold("Hunkyard Triage")} ${ansi.dim(`· ${scope} · ${session.target.provider}/${session.target.model}`)}`;
	const right = `${ansi.yellow(`${counts.open} open`)} · ${ansi.green(`${counts.accepted} accepted`)} · ${ansi.dim(`${counts.dismissed} dismissed`)}`;
	return [truncateAnsi(`${left}   ${right}`, width), ansi.dim("─".repeat(Math.min(width, 100)))];
};

const renderFindingStrip = (findings: Finding[], selectedIndex: number, interaction: Interaction, runId: string, ansi: Ansi, width: number) => {
	const maxRows = 4;
	const start = Math.max(0, Math.min(selectedIndex - 1, findings.length - maxRows));
	return findings.slice(start, start + maxRows).map((finding, offset) => {
		const index = start + offset;
		const active = index === selectedIndex;
		const marker = active ? ansi.bold(ansi.cyan(">")) : " ";
		const status = effectiveStatus(interaction, runId, finding);
		const tag = status === "open" ? ansi.dim("[open]") : (dispositionBadge(finding, interaction, runId, ansi) ?? "");
		const title = active ? ansi.bold(finding.title) : finding.title;
		return truncateAnsi(
			`${marker} ${ansi.dim(`${index + 1}/${findings.length}`)} ${severityBadge(finding.severity, ansi)} ${finding.file}:${finding.line} ${title} ${tag}`,
			width,
		);
	});
};

const renderFindingBody = (session: ReviewSession, finding: Finding, interaction: Interaction, ansi: Ansi, width: number, bodyLimit: number) => {
	const runId = session.runId ?? session.id;
	const location = `${finding.file}:${finding.line}${finding.side === "old" ? " (old)" : ""}`;
	const agents = finding.attributions?.map((entry) => entry.agent).join(", ");
	const meta = [
		severityBadge(finding.severity, ansi),
		ansi.bold(location),
		verifierBadge(session, finding, ansi),
		dispositionBadge(finding, interaction, runId, ansi) ?? ansi.dim("[open]"),
		agents ? ansi.dim(`(${agents})`) : null,
	]
		.filter(Boolean)
		.join(" ");
	const excerpt = extractDiffExcerpt(session.snapshot, finding);
	const codeLines = excerpt ? formatDiffExcerpt(excerpt, ansi, width) : wrapText(`Evidence: ${finding.evidence}`, width, "  ");
	return [
		truncateAnsi(meta, width),
		truncateAnsi(ansi.bold(finding.title), width),
		...codeLines,
		"",
		...wrapText(finding.explanation, width, "  "),
		...wrapText(`Fix: ${finding.recommendation}`, width, "  ").map((line, index) => (index === 0 ? ansi.cyan(line) : line)),
	].slice(0, Math.max(4, bodyLimit));
};

const renderFooter = (mode: TuiMode, statusLine: string, ansi: Ansi, width: number) => {
	const notice = statusLine ? truncateAnsi(statusLine, width) : "";
	if (mode === "dismiss") {
		const choices = dismissReasonChoices.map((choice) => `${ansi.bold(choice.key)} ${choice.label}`).join("  ");
		return [notice, truncateAnsi(`${ansi.bold("Dismiss:")} ${choices}  ${ansi.dim("Esc cancel")}`, width)];
	}
	if (mode === "handoff") return [notice, truncateAnsi(ansi.dim("Enter/p print & quit  Esc/h back  q quit"), width)];
	return [notice, truncateAnsi(ansi.dim("j/k move  a accept  d dismiss  u undo  h handoff  o browser  q quit"), width)];
};

export const renderTuiScreen = (params: {
	session: ReviewSession;
	interaction: Interaction;
	findings: Finding[];
	selectedIndex: number;
	mode: TuiMode;
	statusLine: string;
	handoff: { prompt: string; copied: boolean } | null;
	ansi: Ansi;
	output: TuiOutputStream;
}) => {
	const width = Math.max(40, params.output.columns ?? 80);
	const height = Math.max(16, params.output.rows ?? 24);
	const header = renderHeader(params.session, params.interaction, params.ansi, width);
	const footer = renderFooter(params.mode, params.statusLine, params.ansi, width);
	const available = height - header.length - footer.length - 1;
	let body: string[];
	if (params.mode === "handoff" && params.handoff) {
		const badge = params.handoff.copied
			? params.ansi.green("Copied handoff prompt to clipboard.")
			: params.ansi.yellow("Clipboard unavailable; preview below.");
		body = [badge, "", ...params.handoff.prompt.split("\n").flatMap((line) => wrapText(line, width))].slice(0, Math.max(4, available));
	} else if (!params.findings.length) {
		body = ["", params.ansi.green("No findings in this review."), params.ansi.dim("Press h for handoff, o to open in browser, or q to quit.")];
	} else {
		const runId = params.session.runId ?? params.session.id;
		const strip = renderFindingStrip(params.findings, params.selectedIndex, params.interaction, runId, params.ansi, width);
		const finding = params.findings[params.selectedIndex];
		const detail = finding ? renderFindingBody(params.session, finding, params.interaction, params.ansi, width, available - strip.length - 1) : [];
		body = [...strip, params.ansi.dim("─".repeat(Math.min(width, 100))), ...detail];
	}
	params.output.write(`${terminalControl.clearScreen}${[...header, ...body, "", ...footer].join("\n")}`);
};
