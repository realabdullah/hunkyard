import { describe, expect, it } from "vitest";
import { applyHunks, hunkCovers, onlyNewline, parseHunks } from "./patch-hunks";

const source = ["a", "b", "if (x == y) {", "c", "d", "e", "f", "g", "h", "stored.token = '';", "end"].join("\n").concat("\n");

// Two hunks: the fix at line 3, and an extra change at line 10 that also drops the final newline.
const preview = [
	'--- "f.ts"',
	'+++ "f.ts"',
	"@@ -2,3 +2,3 @@",
	" b",
	"-if (x == y) {",
	"+if (same(x, y)) {",
	" c",
	"@@ -9,3 +9,4 @@",
	" h",
	"-stored.token = '';",
	"-end",
	"+if (!stored) return;",
	"+stored.token = '';",
	"+end",
	"\\ No newline at end of file",
].join("\n");

describe("patch hunks", () => {
	const hunks = parseHunks(preview);

	it("finds the hunk a finding is about", () => {
		expect(hunks.map((hunk) => hunkCovers(hunk, 3))).toEqual([true, false]);
		expect(hunks[1]?.endsWithNewline).toEqual({ old: true, new: false });
	});

	it("rebuilds the whole fix when every hunk is kept", () => {
		const fixed = applyHunks(source, hunks, () => true);
		expect(fixed).toBe(["a", "b", "if (same(x, y)) {", "c", "d", "e", "f", "g", "h", "if (!stored) return;", "stored.token = '';", "end"].join("\n"));
	});

	it("leaves a hunk out, keeping the frozen lines and final newline there", () => {
		const fixed = applyHunks(source, hunks, (hunk) => hunk.id === 0);
		expect(fixed).toBe(source.replace("if (x == y) {", "if (same(x, y)) {"));
	});

	it("tells a newline-only hunk apart", () => {
		const [newline] = parseHunks(["@@ -1 +1 @@", "-end", "+end", "\\ No newline at end of file"].join("\n"));
		expect(newline && onlyNewline(newline)).toBe(true);
		expect(hunks.some(onlyNewline)).toBe(false);
	});
});
