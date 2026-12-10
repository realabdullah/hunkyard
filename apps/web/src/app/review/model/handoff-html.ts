import { type Finding, redactSecrets } from "@hunkyard/domain";
import type { DiffRow } from "./diff-rows";
import type { HandoffFile, Note, Verdict } from "./handoff";

type HtmlReportInput = {
	files: HandoffFile[];
	findings: Finding[];
	notes: Note[];
	scope?: string | undefined;
	detailed: boolean;
	verdict?: Verdict | undefined;
	summary: string;
};

const escapeHtml = (value: string) =>
	value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const clip = (text: string | null | undefined, max = 240) => {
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

const toneClass = (severity: Finding["severity"]) => {
	if (severity === "critical" || severity === "high") return "high";
	if (severity === "medium" || severity === "major") return "medium";
	return "low";
};

const brandMark = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="2" y="4" width="8" height="16" rx="2.5" fill="currentColor"/><rect x="14" y="4" width="8" height="10" rx="2.5" fill="currentColor" opacity="0.35"/><circle cx="18" cy="18" r="2.25" fill="currentColor"/></svg>`;

const reportCss = `
:root {
	color-scheme: light dark;
	--bg: #f6f7f9;
	--card: #ffffff;
	--sunk: #f1f3f6;
	--line: #e4e7ec;
	--line-strong: #d0d5dd;
	--ink: #101828;
	--ink-2: #344054;
	--ink-3: #667085;
	--high: #c81e1e;
	--high-bg: #fef2f2;
	--medium: #b45309;
	--medium-bg: #fffbeb;
	--low: #3b556e;
	--low-bg: #f1f5f9;
	--note: #0f766e;
	--note-bg: #f0fdfa;
	--fix-bg: #f8fafc;
}
@media (prefers-color-scheme: dark) {
	:root {
		--bg: #111317;
		--card: #181b20;
		--sunk: #13161b;
		--line: #272b33;
		--line-strong: #363c47;
		--ink: #f2f4f7;
		--ink-2: #d0d5dd;
		--ink-3: #98a2b3;
		--high: #f87171;
		--high-bg: #2c1618;
		--medium: #fbbf24;
		--medium-bg: #292013;
		--low: #93c5fd;
		--low-bg: #1a2230;
		--note: #5eead4;
		--note-bg: #122726;
		--fix-bg: #1d222a;
	}
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: var(--bg); color: var(--ink); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Inter", system-ui, sans-serif; font-size: 14px; line-height: 1.6; -webkit-font-smoothing: antialiased; }
.page { max-width: 820px; margin: 0 auto; padding: 36px 24px 56px; display: grid; gap: 24px; }
.header { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 24px 26px; display: grid; gap: 14px; }
.brand { display: inline-flex; align-items: center; gap: 8px; font-size: 12px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; color: var(--ink-3); }
h1 { margin: 0; font-size: 24px; font-weight: 650; letter-spacing: -0.025em; line-height: 1.2; color: var(--ink); }
.meta { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.pill { display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px; border-radius: 999px; font-size: 12px; font-weight: 500; background: var(--sunk); color: var(--ink-2); border: 1px solid var(--line); }
.pill.high { background: var(--high-bg); color: var(--high); border-color: transparent; }
.pill.medium { background: var(--medium-bg); color: var(--medium); border-color: transparent; }
.pill.low { background: var(--low-bg); color: var(--low); border-color: transparent; }
.pill.note { background: var(--note-bg); color: var(--note); border-color: transparent; }
.summary { margin: 0; padding: 12px 14px; border-left: 3px solid var(--ink); border-radius: 0 8px 8px 0; background: var(--sunk); color: var(--ink-2); white-space: pre-wrap; }
.file { display: grid; gap: 12px; }
.file-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding-bottom: 6px; border-bottom: 1px solid var(--line); break-after: avoid; }
.file-path { font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace; font-size: 13px; font-weight: 600; color: var(--ink); word-break: break-all; }
.file-count { font-size: 12px; color: var(--ink-3); white-space: nowrap; }
.card { background: var(--card); border: 1px solid var(--line); border-left: 3.5px solid var(--low); border-radius: 10px; padding: 16px 18px; display: grid; gap: 10px; break-inside: avoid; }
.card.high { border-left-color: var(--high); }
.card.medium { border-left-color: var(--medium); }
.card.note { border-left-color: var(--note); }
.card-top { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.loc { font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace; font-size: 11.5px; font-weight: 600; padding: 2px 7px; border-radius: 5px; background: var(--sunk); color: var(--ink-2); }
.sev { font-size: 11px; font-weight: 650; text-transform: uppercase; letter-spacing: 0.04em; padding: 2px 7px; border-radius: 5px; background: var(--low-bg); color: var(--low); }
.sev.high { background: var(--high-bg); color: var(--high); }
.sev.medium { background: var(--medium-bg); color: var(--medium); }
.sev.note { background: var(--note-bg); color: var(--note); }
.card-title { margin: 0; font-size: 15px; font-weight: 600; color: var(--ink); letter-spacing: -0.01em; }
.snippet { margin: 0; padding: 10px 12px; border-radius: 7px; background: var(--sunk); border: 1px solid var(--line); font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace; font-size: 12.5px; line-height: 1.5; color: var(--ink); overflow-x: auto; white-space: pre-wrap; word-break: break-word; }
.why { margin: 0; color: var(--ink-2); white-space: pre-wrap; }
.fix { padding: 10px 12px; border-radius: 8px; background: var(--fix-bg); border: 1px solid var(--line); display: grid; gap: 3px; }
.fix-label { font-size: 11px; font-weight: 650; letter-spacing: 0.05em; text-transform: uppercase; color: var(--ink-3); }
.fix-text { margin: 0; color: var(--ink); font-weight: 500; white-space: pre-wrap; }
.empty { text-align: center; padding: 28px; color: var(--ink-3); background: var(--card); border: 1px dashed var(--line-strong); border-radius: 12px; }
.footer { text-align: center; font-size: 12px; color: var(--ink-3); padding-top: 8px; }
@page { margin: 16mm; }
@media print {
	:root {
		color-scheme: light;
		--bg: #ffffff;
		--card: #ffffff;
		--sunk: #f5f6f8;
		--line: #dfe3e8;
		--line-strong: #c8cfd8;
		--ink: #101828;
		--ink-2: #344054;
		--ink-3: #667085;
		--high: #c81e1e;
		--high-bg: #fef2f2;
		--medium: #b45309;
		--medium-bg: #fffbeb;
		--low: #3b556e;
		--low-bg: #f1f5f9;
		--note: #0f766e;
		--note-bg: #f0fdfa;
		--fix-bg: #f8fafc;
	}
	* { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
	.page { max-width: none; padding: 0; }
	.header, .card { box-shadow: none; }
}
`;

const renderFindingCard = (finding: Finding, rows: DiffRow[], detailed: boolean) => {
	const tone = toneClass(finding.severity);
	const where = `Line ${finding.line}${finding.side === "old" ? " (removed)" : ""}`;
	const title = escapeHtml(redactSecrets(finding.title.trim()));
	const snippet = codeAt(rows, finding.line, finding.side) ?? clip(finding.evidence);
	const explanation = escapeHtml(redactSecrets(finding.explanation.trim()));
	const recommendation = escapeHtml(redactSecrets(finding.recommendation.trim()));
	return [
		`<article class="card ${tone}">`,
		`<div class="card-top"><span class="loc">${escapeHtml(where)}</span><span class="sev ${tone}">${escapeHtml(finding.severity)}</span></div>`,
		`<h3 class="card-title">${title}</h3>`,
		snippet ? `<pre class="snippet"><code>${escapeHtml(snippet)}</code></pre>` : "",
		detailed ? `<p class="why">${explanation}</p>` : "",
		`<div class="fix"><span class="fix-label">Suggested fix</span><p class="fix-text">${recommendation}</p></div>`,
		`</article>`,
	]
		.filter(Boolean)
		.join("\n");
};

const renderNoteCard = (note: Note, rows: DiffRow[]) => {
	const where = note.line === null ? "Whole file" : `Line ${note.line}${note.side === "old" ? " (removed)" : ""}`;
	const snippet = codeAt(rows, note.line, note.side);
	const body = escapeHtml(redactSecrets(note.text.trim()));
	return [
		`<article class="card note">`,
		`<div class="card-top"><span class="loc">${escapeHtml(where)}</span><span class="sev note">Note</span></div>`,
		snippet ? `<pre class="snippet"><code>${escapeHtml(snippet)}</code></pre>` : "",
		`<p class="why">${body}</p>`,
		`</article>`,
	]
		.filter(Boolean)
		.join("\n");
};

const severityPills = (findings: Finding[], notes: Note[]) => {
	const high = findings.filter((entry) => toneClass(entry.severity) === "high").length;
	const medium = findings.filter((entry) => toneClass(entry.severity) === "medium").length;
	const low = findings.length - high - medium;
	return [
		high ? `<span class="pill high">${high} high</span>` : "",
		medium ? `<span class="pill medium">${medium} medium</span>` : "",
		low ? `<span class="pill low">${low} low</span>` : "",
		notes.length ? `<span class="pill note">${notes.length} note${notes.length === 1 ? "" : "s"}</span>` : "",
	]
		.filter(Boolean)
		.join("");
};

/** Renders a self-contained, print-ready HTML report of selected findings and notes. */
export const buildHtmlReport = ({ files, findings, notes, scope, detailed, verdict, summary }: HtmlReportInput) => {
	const rowsByPath = new Map(files.map((file) => [file.path, file.rows]));
	const known = files.map((file) => file.path);
	const knownSet = new Set(known);
	const itemPaths = [...findings.map((entry) => entry.file), ...notes.map((entry) => entry.path)];
	const extra = [...new Set(itemPaths.filter((path) => !knownSet.has(path)))].sort();

	const sections = [...known, ...extra].flatMap((path) => {
		const rows = rowsByPath.get(path) ?? [];
		const items = [
			...findings.filter((entry) => entry.file === path).map((entry) => ({ line: entry.line, html: renderFindingCard(entry, rows, detailed) })),
			...notes.filter((entry) => entry.path === path).map((entry) => ({ line: entry.line ?? 0, html: renderNoteCard(entry, rows) })),
		].sort((a, b) => a.line - b.line);
		if (!items.length) return [];
		const count = `${items.length} item${items.length === 1 ? "" : "s"}`;
		return [
			`<section class="file"><header class="file-head"><span class="file-path">${escapeHtml(path)}</span><span class="file-count">${count}</span></header>${items.map((item) => item.html).join("\n")}</section>`,
		];
	});

	const total = findings.length + notes.length;
	const cleanSummary = summary.trim() ? escapeHtml(redactSecrets(summary.trim())) : "";
	const verdictBadge = verdict ? `<span class="pill">${verdict === "approve" ? "Approved" : "Changes requested"}</span>` : "";
	const scopeBadge = scope ? `<span class="pill">${escapeHtml(scope)}</span>` : "";
	const docTitle = scope ? `Code Review · ${scope}` : "Code Review Findings";
	const bodyContent =
		sections.length > 0
			? sections.join("\n")
			: `<div class="empty">${verdict === "approve" ? "Review approved. No changes requested." : "No findings or notes selected."}</div>`;

	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(docTitle)}</title>
<style>${reportCss}</style>
</head>
<body>
<main class="page">
<header class="header">
<div class="brand">${brandMark}<span>Hunkyard Review</span></div>
<h1>${escapeHtml(docTitle)}</h1>
<div class="meta">${scopeBadge}${verdictBadge}<span class="pill">${total} item${total === 1 ? "" : "s"} across ${sections.length} file${sections.length === 1 ? "" : "s"}</span>${severityPills(findings, notes)}</div>
${cleanSummary ? `<p class="summary">${cleanSummary}</p>` : ""}
</header>
${bodyContent}
<footer class="footer">Generated locally with Hunkyard · Secrets redacted</footer>
</main>
</body>
</html>`;
};

/** Prints an HTML report via a hidden iframe so the browser saves a crisp, vector PDF with zero dependencies. */
export const printHtmlAsPdf = (html: string) => {
	const frame = document.createElement("iframe");
	frame.style.position = "fixed";
	frame.style.width = "0";
	frame.style.height = "0";
	frame.style.border = "0";
	frame.style.visibility = "hidden";
	let printed = false;
	const cleanup = () => {
		window.setTimeout(() => frame.remove(), 500);
	};
	frame.onload = () => {
		if (printed) return;
		const win = frame.contentWindow;
		if (!win || !frame.contentDocument?.body?.childElementCount) return;
		printed = true;
		win.addEventListener("afterprint", cleanup, { once: true });
		win.focus();
		win.print();
	};
	// Set srcdoc before appending so the browser does not fire a premature about:blank load event.
	frame.srcdoc = html;
	document.body.appendChild(frame);
};
