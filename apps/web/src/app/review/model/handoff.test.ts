import { SessionSchema } from "@hunkyard/domain";
import { expect, it } from "vitest";
import type { DiffRow } from "./diff-rows";
import { buildHandoff, type Note } from "./handoff";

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
const accepted = SessionSchema.shape.findings.element.parse({
	id: crypto.randomUUID(),
	file: "src/auth/session.ts",
	line: 2,
	severity: "high",
	title: "Token compared with ==",
	explanation: "Why",
	evidence: "if (stored.token == presented) {",
	recommendation: "Use timingSafeEqual.",
	status: "open",
	snapshotId: crypto.randomUUID(),
	model: "qwen",
	provider: "ollama",
	policyHash: "hash",
	promptVersion: "specialists-v2",
});

it("hands over accepted findings and notes by file in route order, with the line each points at", () => {
	const text = buildHandoff({
		files,
		notes: [note("src/auth/session.ts", null, "Split this file."), note("src/db/token.ts", 2, "Use crypto.")],
		accepted: [accepted],
		verdict: "request-changes",
		summary: "Close, three things.",
	});
	expect(text.indexOf("## src/db/token.ts")).toBeLessThan(text.indexOf("## src/auth/session.ts"));
	expect(text).toContain("- Line 2 `const token = Math.random();`: Use crypto.");
	expect(text).toContain("- Line 2 `if (stored.token == presented) {`: Token compared with ==. Use timingSafeEqual.");
	expect(text).toContain("- Whole file: Split this file.");
	expect(text).toContain("Close, three things.");
	expect(buildHandoff({ files, notes: [], accepted: [], verdict: "approve", summary: "" })).toBe(
		"I reviewed your changes (2 files) and approve them.",
	);
});
