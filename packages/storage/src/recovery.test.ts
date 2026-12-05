import { createHash } from "node:crypto";
import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createReviewService } from "@hunkyard/core";
import { ModelTargetSchema, PluginManifestSchema } from "@hunkyard/domain";
import { captureStaged } from "@hunkyard/git";
import { createGitFixture } from "@hunkyard/testing";
import { expect, test } from "vitest";
import { backupHistory, restoreHistory } from "./recovery";
import { createSqliteSessionStore } from "./sqlite";

const manifest = {
	apiVersion: 1,
	id: "resource-lifetime",
	version: "1.0.0",
	description: "Find resource leaks.",
	permissions: ["snapshot:read"],
	instructions: "Find leaks in changed lines.",
};
test("consistent backup restores immutable runs and interactions; refuses overwrite, corrupt input and wrong repository", async () => {
	const fixture = await createGitFixture();
	const temporary = await mkdtemp(join(tmpdir(), "hunkyard-recovery-"));
	try {
		await writeFile(join(fixture.root, "example.ts"), "export const value = 2;\n");
		await fixture.git("add", "example.ts");
		const snapshot = await captureStaged(fixture.root);
		const root = snapshot.repoRoot;
		const store = createSqliteSessionStore(root);
		const bundle = {
			plugin: PluginManifestSchema.parse(manifest),
			version: 1 as const,
			instructions: [],
			sources: [],
			exclusions: [],
		};
		const policy = {
			...bundle,
			hash: createHash("sha256").update(JSON.stringify(bundle)).digest("hex"),
		};
		let pluginEnabled = true;
		const service = createReviewService({
			root,
			store,
			captureStaged: async () => snapshot,
			resolvePolicy: async () => {
				if (pluginEnabled) return policy;
				const { plugin: _plugin, ...plain } = bundle;
				return { ...plain, hash: createHash("sha256").update(JSON.stringify(plain)).digest("hex") };
			},
			loadTarget: async () => ModelTargetSchema.parse({ repository: root, cloudConsent: false }),
			agent: {
				review: async (input) => {
					expect(input.plugin).toEqual(bundle.plugin);
					return [];
				},
			},
		});
		const session = await service.start();
		await service.execute(session.id);
		const interaction = await store.interaction(session.id);
		await store.saveInteraction({ ...interaction, revision: 1 }, 0);
		const completed = await store.get(session.id);
		expect(completed?.status).toBe("completed");
		pluginEnabled = false;
		const rerun = await service.rerun(session.id, completed?.revision ?? -1);
		expect(rerun?.policy.plugin).toEqual(bundle.plugin);
		await service.execute(session.id);
		const expected = await store.get(session.id);
		expect(expected?.status).toBe("completed");
		pluginEnabled = true;
		const pending = await service.start();
		const backup = join(temporary, "backup.db");
		const lease = await store.acquireRuntime();
		await backupHistory(root, backup);
		await lease.release();
		await expect(backupHistory(root, backup)).rejects.toThrow();
		await expect(restoreHistory(root, backup)).rejects.toThrow(/absent/);
		const other = await createGitFixture();
		try {
			await expect(restoreHistory(other.root, backup)).rejects.toThrow(/another repository/);
		} finally {
			await other.dispose();
		}
		await rename(join(root, ".hunkyard/sqlite"), join(root, ".hunkyard/preserved"));
		const corrupt = join(temporary, "corrupt.db");
		await writeFile(corrupt, "not sqlite");
		await expect(restoreHistory(root, corrupt)).rejects.toThrow();
		expect(await restoreHistory(root, backup)).toMatchObject({ restored: 2, interrupted: 1 });
		const restored = createSqliteSessionStore(root);
		expect(await restored.get(session.id)).toEqual(expected);
		expect((await restored.get(pending.id))?.status).toBe("cancelled");
		expect(await restored.interaction(session.id)).toEqual({ ...interaction, revision: 1 });
		expect(await restored.runs(session.id)).toHaveLength(2);
		expect(await readFile(join(root, "example.ts"), "utf8")).toBe("export const value = 2;\n");
	} finally {
		await fixture.dispose();
		await rm(temporary, { recursive: true, force: true });
	}
});
