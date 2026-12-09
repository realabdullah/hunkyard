import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { captureStaged } from "@hunkyard/git";
import { stagedFinding, withStagedChange } from "@hunkyard/testing";
import { expect, test } from "vitest";
import { validateFindings } from "./finding-validation";
import { changedLines } from "./ranges";

test("finding anchors reject other files, unchanged lines and invented evidence, and accept deletions and quoted paths", async () => {
	await withStagedChange(async ({ root, git, snapshot }) => {
		expect(validateFindings(snapshot, [stagedFinding])).toHaveLength(1);
		for (const finding of [
			{ ...stagedFinding, file: "other.ts" },
			{ ...stagedFinding, line: 3 },
			{ ...stagedFinding, evidence: "invented" },
		])
			expect(() => validateFindings(snapshot, [finding])).toThrow();
		const deletion = { ...stagedFinding, side: "old" as const, evidence: "value = 1" };
		expect(validateFindings(snapshot, [deletion])).toHaveLength(1);
		// Windows filenames cannot contain a tab.
		const name = process.platform === "win32" ? "ü name.ts" : "ü\tname.ts";
		await writeFile(join(root, name), "new content\n");
		await git("add", name);
		const unusual = await captureStaged(root);
		expect(changedLines(unusual).get(`new:${name}`)?.has(1)).toBe(true);
	});
});

test("unchanged context lines cannot become findings", async () => {
	await withStagedChange(async ({ root, git }) => {
		await writeFile(join(root, "example.ts"), "const unchanged = 1;\nconst changed = 1;\n");
		await git("add", "example.ts");
		await git("commit", "-m", "test: establish context");
		await writeFile(join(root, "example.ts"), "const unchanged = 1;\nconst changed = 2;\n");
		await git("add", "example.ts");
		const snapshot = await captureStaged(root);
		expect(() => validateFindings(snapshot, [{ ...stagedFinding, line: 1, evidence: "unchanged = 1" }])).toThrow("outside");
		expect(validateFindings(snapshot, [{ ...stagedFinding, line: 2, evidence: "changed = 2" }])).toHaveLength(1);
	});
});
