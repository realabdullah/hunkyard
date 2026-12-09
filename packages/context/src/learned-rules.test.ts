import { mkdir, readFile, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { withStagedChange } from "@hunkyard/testing";
import { expect, test } from "vitest";
import { approveLearnedRule, dismissLearnedSuggestion, readApprovedLearnedRules, readDismissedSuggestions, removeLearnedRule } from "./learned-rules";
import { resolvePolicy } from "./policy";

test("approved learned rules write safely to .hunkyard/review.md, preserve custom prose, feed policy, and clean up on removal", async () => {
	await withStagedChange(async ({ root }) => {
		await mkdir(join(root, ".hunkyard"), { recursive: true });
		await writeFile(join(root, ".hunkyard", "review.md"), "Always verify auth guards.\n");

		const approved = await approveLearnedRule(root, { id: "rule-1", text: 'Do not flag "Unused parameter" in src/**.' });
		expect(approved.map((entry) => entry.text)).toEqual(['Do not flag "Unused parameter" in src/**.']);

		const content = await readFile(join(root, ".hunkyard", "review.md"), "utf8");
		expect(content).toContain("Always verify auth guards.");
		expect(content).toContain('## Learned rules\n\n- Do not flag "Unused parameter" in src/**.');

		const policy = await resolvePolicy(root);
		expect(policy.sources.some((source) => source.path === ".hunkyard/review.md")).toBe(true);
		expect(policy.instructions.join("\n")).toContain('Do not flag "Unused parameter" in src/**.');

		await removeLearnedRule(root, { id: approved[0]!.id, text: approved[0]!.text, count: 2 });
		expect(await readApprovedLearnedRules(root)).toEqual([]);
		expect(await readFile(join(root, ".hunkyard", "review.md"), "utf8")).toBe("Always verify auth guards.\n");
		expect(await readDismissedSuggestions(root)).toEqual({ [approved[0]!.id]: 2 });

		// When .hunkyard/review.md holds only learned rules, removing the last rule deletes the empty file.
		await writeFile(join(root, ".hunkyard", "review.md"), "# Learned rules\n\n- Temporary rule\n");
		const only = await readApprovedLearnedRules(root);
		await removeLearnedRule(root, { id: only[0]!.id, text: only[0]!.text });
		await expect(stat(join(root, ".hunkyard", "review.md"))).rejects.toThrow();
		await dismissLearnedSuggestion(root, { id: "s-1", count: 3 });
		expect((await readDismissedSuggestions(root))["s-1"]).toBe(3);
	});
});

test("learned rules reject symlink escapes on .hunkyard/review.md", async () => {
	await withStagedChange(async ({ root }) => {
		await mkdir(join(root, ".hunkyard"), { recursive: true });
		await symlink("/etc/passwd", join(root, ".hunkyard", "review.md"));
		await expect(readApprovedLearnedRules(root)).rejects.toThrow("Unsafe");
		await expect(approveLearnedRule(root, { id: "x", text: "Rule" })).rejects.toThrow("Unsafe");
	});
});
