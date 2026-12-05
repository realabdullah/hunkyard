import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { loadTarget, resolvePolicy } from "@hunkyard/context";
import { captureSnapshot } from "@hunkyard/git";
import { withUserConfig } from "@hunkyard/testing";
import { expect, test } from "vitest";
import { buildFrozenContext } from "./context";

test("pruned Git navigation falls back visibly to retained sources when a saved snapshot is rerun", async () =>
	withUserConfig(async ({ root, git }) => {
		await writeFile(join(root, "example.ts"), "export const saved = 2;\n");
		await git("add", ".");
		const snapshot = await captureSnapshot(root);
		const policy = await resolvePolicy(root, snapshot.files);
		const target = await loadTarget(root);
		const original = await buildFrozenContext(snapshot, policy, target);
		await git("reset", "--mixed", "HEAD");
		await git("prune", "--expire=now");
		const rebuilt = await buildFrozenContext(snapshot, policy, target, original);
		expect(rebuilt.files).toEqual(["example.ts"]);
		expect(rebuilt.entries?.[0]?.text).toContain("saved = 2");
		expect(rebuilt.omissions?.some((entry) => entry.reason.includes("navigation tree unavailable"))).toBe(true);
	}));
