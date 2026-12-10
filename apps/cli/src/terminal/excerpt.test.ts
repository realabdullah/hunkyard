import { SnapshotSchema } from "@hunkyard/domain";
import { describe, expect, it } from "vitest";
import { createAnsi } from "./ansi";
import { extractDiffExcerpt, formatDiffExcerpt } from "./excerpt";

const longPatch = [
	"diff --git a/src/calc.ts b/src/calc.ts",
	"index 1111111..2222222 100644",
	"--- a/src/calc.ts",
	"+++ b/src/calc.ts",
	"@@ -10,12 +10,13 @@ export const calc = () => {",
	" const a = 1;",
	" const b = 2;",
	" const c = 3;",
	" const d = 4;",
	"-const oldSum = a + b;",
	"+const newSum = a == b;",
	" const e = 5;",
	" const f = 6;",
	" const g = 7;",
	" const h = 8;",
	" const i = 9;",
	" const j = 10;",
	" const k = 11;",
].join("\n");

const snapshot = SnapshotSchema.parse({
	version: 2,
	id: "00000000-0000-4000-8000-000000000001",
	scope: "staged",
	repoRoot: "/tmp/repo",
	repositoryGitDir: "/tmp/repo/.git",
	headSha: "0123456789abcdef0123456789abcdef01234567",
	baseTree: "1111111111111111111111111111111111111111",
	indexTree: "2222222222222222222222222222222222222222",
	diffHash: "3333333333333333333333333333333333333333333333333333333333333333",
	gitVersion: "2.46.0",
	files: ["src/calc.ts"],
	changes: [
		{
			status: "M",
			oldPath: "src/calc.ts",
			newPath: "src/calc.ts",
			oldMode: "100644",
			newMode: "100644",
			oldOid: "1111111111111111111111111111111111111111",
			newOid: "2222222222222222222222222222222222222222",
			binary: false,
		},
	],
	sources: [],
	diff: longPatch,
	createdAt: "2026-12-10T00:00:00.000Z",
});

describe("diff excerpt extraction", () => {
	it("extracts +-3 lines around a new-side finding and highlights the target line", () => {
		const excerpt = extractDiffExcerpt(snapshot, { file: "src/calc.ts", line: 14, side: "new" });
		expect(excerpt).not.toBeNull();
		expect(excerpt?.hunkHeader).toContain("@@ -10,12 +10,13 @@");
		expect(excerpt?.lines.map((line) => line.text)).toEqual([
			"const c = 3;",
			"const d = 4;",
			"const oldSum = a + b;",
			"const newSum = a == b;",
			"const e = 5;",
			"const f = 6;",
			"const g = 7;",
		]);
		expect(excerpt?.lines.filter((line) => line.highlighted).map((line) => line.newLine)).toEqual([14]);

		const formatted = formatDiffExcerpt(excerpt!, createAnsi(false));
		expect(formatted[2]).toBe("    14 - const oldSum = a + b;");
		expect(formatted[3]).toBe("  > 14 + const newSum = a == b;");
	});

	it("anchors old-side deletions accurately and clamps at hunk boundaries", () => {
		const excerpt = extractDiffExcerpt(snapshot, { file: "src/calc.ts", line: 14, side: "old" });
		expect(excerpt).not.toBeNull();
		expect(excerpt?.lines.filter((line) => line.highlighted).map((line) => line.oldLine)).toEqual([14]);
		expect(excerpt?.lines[0]?.text).toBe("const b = 2;");
		expect(excerpt?.lines.at(-1)?.text).toBe("const f = 6;");

		const clamped = extractDiffExcerpt(snapshot, { file: "src/calc.ts", line: 10, side: "new" });
		expect(clamped?.lines[0]?.newLine).toBe(10);
		expect(clamped?.lines).toHaveLength(4);
	});

	it("returns null for missing files or binary changes", () => {
		expect(extractDiffExcerpt(snapshot, { file: "missing.ts", line: 1, side: "new" })).toBeNull();
		const binary = {
			...snapshot,
			changes: [{ ...snapshot.changes[0]!, binary: true }],
		};
		expect(extractDiffExcerpt(binary, { file: "src/calc.ts", line: 14, side: "new" })).toBeNull();
	});
});
