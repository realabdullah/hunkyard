import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createCorrectnessReviewer } from "@hunkyard/agents";
import { collectContext, loadTarget, resolvePolicy, scopedInstructions } from "@hunkyard/context";
import { createReviewService } from "@hunkyard/core";
import { captureSnapshot, runBytes, treeEntries } from "@hunkyard/git";
import { createSqliteSessionStore } from "@hunkyard/storage";
import { expect, test } from "vitest";
import { withUserConfig } from "./user-config-fixture";

const reader = async (root: string, tree: string) => ({
	entries: await treeEntries(root, tree),
	read: async (oid: string) => (await runBytes(root, ["cat-file", "blob", oid])).toString(),
});

test("runtime contracts persist omission/context/rule provenance; reviewer cannot anchor findings in omitted sources", async () =>
	withUserConfig(async ({ root, git }) => {
		await writeFile(join(root, "example.ts"), "export const value = 2;\n");
		await git("add", ".");
		const store = createSqliteSessionStore(root);
		const service = createReviewService({
			root,
			store,
			captureStaged: async () => captureSnapshot(root),
			capture: captureSnapshot,
			resolvePolicy,
			loadTarget,
			prepareInstructions: scopedInstructions,
			buildContext: async (snapshot, policy, target) => collectContext(snapshot, policy, target, await reader(root, snapshot.indexTree)),
			agent: {
				review: async ({ context }) => {
					expect(context?.entries?.[0]?.text).toContain("value = 2");
					return [];
				},
			},
		});
		const session = await service.start({ kind: "working-tree" });
		await service.execute(session.id);
		const saved = await createSqliteSessionStore(root).get(session.id);
		expect(saved?.status).toBe("completed");
		expect(saved?.context?.entries).toEqual(session.context?.entries);
		const policy = await resolvePolicy(root, session.snapshot.files);
		const target = await loadTarget(root);
		const context = await collectContext(
			session.snapshot,
			policy,
			{ ...target, contextWindow: 1024 },
			await reader(root, session.snapshot.indexTree),
		);
		let requests = 0;
		const reviewer = createCorrectnessReviewer({
			transport: async () => {
				requests += 1;
				throw new Error("No request expected");
			},
		});
		expect(
			await reviewer.review({
				snapshot: session.snapshot,
				instructions: [],
				target,
				exclusions: [],
				signal: new AbortController().signal,
				context,
			}),
		).toEqual([]);
		expect(requests).toBe(0);
		await service.shutdown();
	}));
