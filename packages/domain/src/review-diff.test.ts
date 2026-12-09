import { expect, test } from "vitest";
import { filterPatchHunks, numberedReviewDiff, parseDiffHunks } from "./review-diff";

const twoHunkDiff = [
	"diff --git a/example.ts b/example.ts",
	"index 1111111..2222222 100644",
	"--- a/example.ts",
	"+++ b/example.ts",
	"@@ -1,3 +1,4 @@",
	" const a = 1;",
	"+const b = 2;",
	" const c = 3;",
	"@@ -20,3 +21,3 @@",
	" function keep() {",
	"-  return false;",
	"+  return true;",
	" }",
	"",
].join("\n");

test("parseDiffHunks and filterPatchHunks preserve exact changed-line coordinates for kept hunks", () => {
	const parsed = parseDiffHunks(twoHunkDiff);
	expect(parsed.hunks).toHaveLength(2);
	expect(parsed.hunks[0]).toMatchObject({ oldStart: 1, oldCount: 3, newStart: 1, newCount: 4 });
	expect(parsed.hunks[1]).toMatchObject({ oldStart: 20, oldCount: 3, newStart: 21, newCount: 3 });

	const secondOnly = filterPatchHunks(twoHunkDiff, new Set([1]));
	expect(secondOnly).not.toContain("+const b = 2;");
	expect(numberedReviewDiff(secondOnly)).toContain("-21|  return false;");
	expect(numberedReviewDiff(secondOnly)).toContain("+22|  return true;");
	expect(filterPatchHunks(twoHunkDiff, new Set())).toBe("");
});
