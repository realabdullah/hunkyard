import { type Finding, redactSecrets, type Walkthrough } from "@hunkyard/domain";
import type { DiffRow } from "./diff-rows";
import { buildHtmlReport, printHtmlAsPdf } from "./handoff-html";

export type Note = Walkthrough["notes"][number];
export type Verdict = "approve" | "request-changes";
export type HandoffFormat = "agent" | "markdown" | "text" | "json" | "html" | "pdf";
export type HandoffFile = { path: string; rows: DiffRow[] };

export const handoffFormatMeta: Record<HandoffFormat, { label: string; ext: string; mime: string }> = {
	agent: { label: "Agent", ext: "md", mime: "text/markdown;charset=utf-8" },
	markdown: { label: "Markdown", ext: "md", mime: "text/markdown;charset=utf-8" },
	text: { label: "Text", ext: "txt", mime: "text/plain;charset=utf-8" },
	json: { label: "JSON", ext: "json", mime: "application/json;charset=utf-8" },
	html: { label: "HTML", ext: "html", mime: "text/html;charset=utf-8" },
	pdf: { label: "PDF", ext: "pdf", mime: "application/pdf" },
};

type HandoffInput = {
	/** Changed files in route order. */
	files: HandoffFile[];
	notes: Note[];
	/** Findings selected to hand off (accepted, open, or cherry-picked). */
	findings: Finding[];
	/** Short context for the diff (e.g. "staged changes", "PR #42", branch name). */
	scope?: string | undefined;
	/** Output format for clipboard copy or file download. */
	format?: HandoffFormat | undefined;
	/** When true, include each finding's full explanation and evidence alongside its recommendation. */
	detailed?: boolean | undefined;
	/** Optional verdict when the reviewer also chooses to record one. */
	verdict?: Verdict | undefined;
	summary: string;
};

const clip = (text: string | null | undefined, max = 160) => {
	const clean = text ? redactSecrets(text).replace(/\s+/g, " ").trim() : "";
	if (!clean) return null;
	return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
};

const codeAt = (rows: DiffRow[], line: number | null, side: "old" | "new") => {
	if (line === null) return null;
	const row = rows.find((entry) =>
		side === "old"
			? entry.kind !== "add" && entry.kind !== "gap" && entry.oldNo === line
			: entry.kind !== "del" && entry.kind !== "gap" && entry.newNo === line,
	);
	return clip(row?.text);
};

const locationOf = (line: number | null, side: "old" | "new") => (line === null ? "Whole file" : `Line ${line}${side === "old" ? " (removed)" : ""}`);

const formatMarkdownFinding = (finding: Finding, rows: DiffRow[], detailed: boolean) => {
	const where = locationOf(finding.line, finding.side);
	const title = redactSecrets(finding.title.trim());
	const recommendation = redactSecrets(finding.recommendation.trim());
	const snippet = codeAt(rows, finding.line, finding.side) ?? clip(finding.evidence);
	const code = snippet ? `\`${snippet.replace(/`/g, "'")}\`` : null;
	if (!detailed) {
		const sep = /[.!?]$/.test(title) ? " " : ". ";
		return `- ${where} [${finding.severity}]${code ? ` ${code}` : ""}: ${title}${sep}${recommendation}`;
	}
	const explanation = redactSecrets(finding.explanation.trim()).replace(/\n/g, "\n    ");
	const rec = recommendation.replace(/\n/g, "\n    ");
	const lines = [`- **${where}** (\`${finding.severity}\`) — **${title}**`];
	if (code) lines.push(`  - Code: ${code}`);
	lines.push(`  - Why: ${explanation}`);
	lines.push(`  - Suggested fix: ${rec}`);
	return lines.join("\n");
};

const formatPlainFinding = (finding: Finding, rows: DiffRow[], detailed: boolean) => {
	const where = locationOf(finding.line, finding.side);
	const title = redactSecrets(finding.title.trim());
	const recommendation = redactSecrets(finding.recommendation.trim());
	const snippet = codeAt(rows, finding.line, finding.side) ?? clip(finding.evidence);
	if (!detailed) {
		const sep = /[.!?]$/.test(title) ? " " : ". ";
		return `- ${where} [${finding.severity}]: ${title}${sep}${recommendation}`;
	}
	const explanation = redactSecrets(finding.explanation.trim());
	const lines = [`- ${where} [${finding.severity}] ${title}`];
	if (snippet) lines.push(`  Code: ${snippet}`);
	lines.push(`  Why: ${explanation}`);
	lines.push(`  Suggested fix: ${recommendation}`);
	return lines.join("\n");
};

const formatMarkdownNote = (note: Note, rows: DiffRow[]) => {
	const where = locationOf(note.line, note.side);
	const snippet = codeAt(rows, note.line, note.side);
	const code = snippet ? ` \`${snippet.replace(/`/g, "'")}\`` : "";
	const body = redactSecrets(note.text.trim()).replace(/\n/g, "\n  ");
	return `- ${where} [note]${code}: ${body}`;
};

const formatPlainNote = (note: Note, rows: DiffRow[]) => {
	const where = locationOf(note.line, note.side);
	const snippet = codeAt(rows, note.line, note.side);
	const code = snippet ? ` (${snippet})` : "";
	const body = redactSecrets(note.text.trim()).replace(/\n/g, "\n  ");
	return `- ${where} [note]${code}: ${body}`;
};

type SectionEntry = { file: string; line: number | null; text: string };

const groupByFile = (files: HandoffFile[], entries: SectionEntry[], heading: (path: string) => string) => {
	const known = files.map((file) => file.path);
	const knownSet = new Set(known);
	const extra = [...new Set(entries.map((entry) => entry.file).filter((file) => !knownSet.has(file)))].sort();
	return [...known, ...extra].flatMap((path) => {
		const group = entries.filter((entry) => entry.file === path).sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
		return group.length ? [[heading(path), ...group.map((entry) => entry.text)].join("\n")] : [];
	});
};

const buildJson = ({ files, notes, findings, scope, detailed, verdict, summary }: Required<Pick<HandoffInput, "detailed">> & HandoffInput) => {
	const rowsByPath = new Map(files.map((file) => [file.path, file.rows]));
	return JSON.stringify(
		{
			...(scope ? { scope } : {}),
			...(verdict ? { verdict } : {}),
			...(summary.trim() ? { summary: redactSecrets(summary.trim()) } : {}),
			findings: findings.map((finding) => ({
				file: finding.file,
				line: finding.line,
				side: finding.side,
				severity: finding.severity,
				title: redactSecrets(finding.title.trim()),
				snippet: codeAt(rowsByPath.get(finding.file) ?? [], finding.line, finding.side) ?? clip(finding.evidence),
				...(detailed ? { explanation: redactSecrets(finding.explanation.trim()) } : {}),
				recommendation: redactSecrets(finding.recommendation.trim()),
			})),
			notes: notes.map((note) => ({
				file: note.path,
				line: note.line,
				side: note.side,
				snippet: codeAt(rowsByPath.get(note.path) ?? [], note.line, note.side),
				text: redactSecrets(note.text.trim()),
			})),
		},
		null,
		2,
	);
};

/**
 * Self-contained review output for coding agents or teammates:
 * selected findings and reviewer notes grouped by file in route order, with secret redaction.
 */
export const buildHandoff = (input: HandoffInput) => {
	const { files, notes, findings, scope, format = "agent", detailed = true, verdict, summary } = input;
	if (format === "html" || format === "pdf") return buildHtmlReport({ files, findings, notes, scope, detailed, verdict, summary });
	if (format === "json") return buildJson({ ...input, detailed });
	const intro = redactSecrets(summary.trim());
	if (verdict === "approve" && findings.length === 0 && notes.length === 0) {
		const target = scope || `${files.length} file${files.length === 1 ? "" : "s"}`;
		return [`Review approved (${target}). No changes requested.`, intro].filter(Boolean).join("\n\n");
	}
	const rowsByPath = new Map(files.map((file) => [file.path, file.rows]));
	const plain = format === "text";
	const entries: SectionEntry[] = [
		...findings.map((finding) => ({
			file: finding.file,
			line: finding.line,
			text: plain
				? formatPlainFinding(finding, rowsByPath.get(finding.file) ?? [], detailed)
				: formatMarkdownFinding(finding, rowsByPath.get(finding.file) ?? [], detailed),
		})),
		...notes.map((note) => ({
			file: note.path,
			line: note.line,
			text: plain ? formatPlainNote(note, rowsByPath.get(note.path) ?? []) : formatMarkdownNote(note, rowsByPath.get(note.path) ?? []),
		})),
	];
	const sections = groupByFile(files, entries, (path) => (plain ? `${path}\n${"-".repeat(path.length)}` : `## ${path}`));
	const total = entries.length;
	if (total === 0) return intro || "No findings or notes selected.";
	const fileCount = sections.length;
	const qualifier = scope ? `${scope} · ` : "";
	const countText = `${qualifier}${total} item${total === 1 ? "" : "s"} across ${fileCount} file${fileCount === 1 ? "" : "s"}`;
	if (format === "markdown") return [`# Code review findings (${countText})`, intro, ...sections].filter(Boolean).join("\n\n");
	if (format === "text") return [`Code review findings (${countText})`, intro, ...sections].filter(Boolean).join("\n\n");
	const header = `Address the following code review findings (${countText}):`;
	const footer = "Address only the points listed above. For each item, note what you changed or explain why it could not be changed.";
	return [header, intro, ...sections, footer].filter(Boolean).join("\n\n");
};

/** Formats a single finding in the chosen format (agent prompt, Markdown, plain text, or JSON). */
export const formatFindingHandoff = (finding: Finding, rows: DiffRow[], scope?: string, format: HandoffFormat = "agent") =>
	buildHandoff({ files: [{ path: finding.file, rows }], notes: [], findings: [finding], scope, format, detailed: true, summary: "" });

/** Triggers a local browser file download (or native print-to-PDF for PDF format). */
export const downloadHandoff = (content: string, format: HandoffFormat, baseName = "hunkyard-findings") => {
	if (format === "pdf") {
		printHtmlAsPdf(content);
		return;
	}
	const meta = handoffFormatMeta[format];
	const url = URL.createObjectURL(new Blob([content], { type: meta.mime }));
	const link = document.createElement("a");
	link.href = url;
	link.download = `${baseName}.${meta.ext}`;
	link.click();
	window.setTimeout(() => URL.revokeObjectURL(url), 1000);
};
