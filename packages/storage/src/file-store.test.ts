import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createReviewService } from "@hunkyard/core";
import { stagedFinding, withStagedChange } from "@hunkyard/testing";
import { expect, test } from "vitest";
import { createFileSessionStore } from "./file-store";
import { validateSnapshot } from "./snapshot-validation";

test("retained snapshot survives index replacement/object pruning and rejects tampering or replacement", async () => {
	await withStagedChange(async ({ root, git, snapshot, policy, target }) => {
		const store = createFileSessionStore(root);
		const service = createReviewService({
			root,
			store,
			captureStaged: async () => snapshot,
			resolvePolicy: async () => policy,
			loadTarget: async () => target,
			agent: { review: async () => [stagedFinding] },
		});
		const session = await service.start();
		await service.execute(session.id);
		await writeFile(join(root, "example.ts"), "new live bytes\n");
		await git("add", "example.ts");
		await git("prune", "--expire=now");
		const saved = await createFileSessionStore(root).get(session.id);
		expect(saved?.status).toBe("completed");
		expect(saved?.snapshot.sources.find((source) => source.oid === snapshot.changes[0]?.newOid)?.text).toContain("value = 2");
		expect(saved?.findings[0]).toMatchObject({
			snapshotId: snapshot.id,
			policyHash: policy.hash,
			model: target.model,
			provider: "ollama",
		});
		expect(() => validateSnapshot({ ...snapshot, diff: "tampered" })).toThrow("integrity");
		const source = snapshot.sources[0];
		expect(() =>
			validateSnapshot({
				...snapshot,
				sources: [{ ...source, bytes: Buffer.from("wrong").toString("base64") }],
			}),
		).toThrow("integrity");
		if (!saved) throw new Error("Missing session");
		await expect(
			store.save({
				...saved,
				revision: saved.revision + 1,
				snapshot: { ...snapshot, createdAt: "2026-10-14T01:00:00.000Z" },
			}),
		).rejects.toThrow("immutable");
		await expect(store.save(saved)).rejects.toThrow("revision conflict");
		await rm(join(root, ".hunkyard", "snapshots-v2", `${snapshot.id}.json`));
		await expect(store.get(session.id)).rejects.toThrow("Immutable snapshot is missing");
	});
});
