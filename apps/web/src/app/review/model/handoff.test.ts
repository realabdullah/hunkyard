import { SessionSchema } from "@hunkyard/domain";
import { expect, it } from "vitest";
import type { DiffRow } from "./diff-rows";
import { buildHandoff, formatFindingHandoff, type Note } from "./handoff";

const rows = (lines: string[]): DiffRow[] => lines.map((text, index) => ({ id: `+${index + 1}`, kind: "add", text, newNo: index + 1 }));
const files = [
	{ path: "src/db/token.ts", rows: rows(["const rows = new Map();", "const token = Math.random();"]) },
	{ path: "src/auth/session.ts", rows: rows(["import { load } from './token';", "if (stored.token == presented) {"]) },
];
const note = (path: string, line: number | null, text: string): Note => ({
	id: crypto.randomUUID(),
	snapshotId: crypto.randomUUID(),
	path,
	side: "new",
	line,
	text,
	createdAt: new Date().toISOString(),
});
const finding = SessionSchema.shape.findings.element.parse({
	id: crypto.randomUUID(),
	file: "src/auth/session.ts",
	line: 2,
	severity: "high",
	title: "Token compared with ==",
	explanation: "Direct equality leaks timing information.",
	evidence: "if (stored.token == presented) {",
	recommendation: "Use timingSafeEqual.",
	status: "open",
	snapshotId: crypto.randomUUID(),
	model: "qwen",
	provider: "ollama",
	policyHash: "hash",
	promptVersion: "specialists-v2",
});

it("builds a self-contained agent handoff in route order with detailed and concise modes", () => {
	const detailed = buildHandoff({
		files,
		notes: [note("src/auth/session.ts", null, "Split this file."), note("src/db/token.ts", 2, "Use crypto.")],
		findings: [finding],
		scope: "staged changes",
		detailed: true,
		summary: "Focus on auth first.",
	});
	expect(detailed.indexOf("## src/db/token.ts")).toBeLessThan(detailed.indexOf("## src/auth/session.ts"));
	expect(detailed).toContain("Address the following code review findings (staged changes · 3 items across 2 files):");
	expect(detailed).toContain("Focus on auth first.");
	expect(detailed).toContain("- Line 2 [note] `const token = Math.random();`: Use crypto.");
	expect(detailed).toContain("- **Line 2** (`high`) — **Token compared with ==**");
	expect(detailed).toContain("  - Code: `if (stored.token == presented) {`");
	expect(detailed).toContain("  - Why: Direct equality leaks timing information.");
	expect(detailed).toContain("  - Suggested fix: Use timingSafeEqual.");
	expect(detailed).toContain("- Whole file [note]: Split this file.");
	expect(detailed).not.toContain("I reviewed your changes");

	const concise = buildHandoff({ files, notes: [], findings: [finding], detailed: false, summary: "" });
	expect(concise).toContain("- Line 2 [high] `if (stored.token == presented) {`: Token compared with ==. Use timingSafeEqual.");
	expect(concise).not.toContain("Why:");
});

it("formats a single finding and neutral approval without assuming authorship", () => {
	const single = formatFindingHandoff(finding, files[1]?.rows ?? [], "PR #42");
	expect(single).toContain("PR #42 · 1 item across 1 file");
	expect(single).toContain("Direct equality leaks timing information.");

	const approved = buildHandoff({ files, notes: [], findings: [], scope: "PR #42", verdict: "approve", summary: "Looks clean." });
	expect(approved).toBe("Review approved (PR #42). No changes requested.\n\nLooks clean.");
});

it("renders teammate-friendly Markdown, plain text, and structured JSON formats", () => {
	const md = buildHandoff({ files, notes: [], findings: [finding], scope: "PR #42", format: "markdown", summary: "" });
	expect(md).toContain("# Code review findings (PR #42 · 1 item across 1 file)");
	expect(md).not.toContain("Address only the points listed above");

	const txt = buildHandoff({ files, notes: [], findings: [finding], scope: "PR #42", format: "text", summary: "" });
	expect(txt).toContain("Code review findings (PR #42 · 1 item across 1 file)");
	expect(txt).toContain("- Line 2 [high] Token compared with ==");
	expect(txt).not.toContain("**");

	const parsed = JSON.parse(buildHandoff({ files, notes: [], findings: [finding], scope: "PR #42", format: "json", summary: "" }));
	expect(parsed.scope).toBe("PR #42");
	expect(parsed.findings[0]?.title).toBe("Token compared with ==");
	expect(parsed.findings[0]?.recommendation).toBe("Use timingSafeEqual.");
});

it("renders an escaped, self-contained editorial HTML/PDF report", () => {
	const html = buildHandoff({
		files,
		notes: [note("src/db/token.ts", 2, "Check <script>alert(1)</script>")],
		findings: [finding],
		scope: "PR #42",
		format: "html",
		summary: "Ready for review.",
	});
	expect(html).toContain("<!doctype html>");
	expect(html).toContain("Code Review · PR #42");
	expect(html).toContain("@media print");
	expect(html).toContain("Token compared with ==");
	expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
	expect(html).not.toContain("<script>alert(1)</script>");
});
