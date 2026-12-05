import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadTarget, resolvePolicy } from "@hunkyard/context";
import { createReviewService } from "@hunkyard/core";
import type { ReviewAgent } from "@hunkyard/core/ports";
import { ReviewOptionsSchema } from "@hunkyard/domain";
import { captureStaged } from "@hunkyard/git";
import { createSqliteSessionStore } from "@hunkyard/storage";
import { benchmarkCases } from "./benchmark-cases";
import { createGitFixture } from "./git-fixture";

export const createSeededReviewFixture = async () => {
	const fixture = await createGitFixture();
	const dir = await mkdtemp(join(tmpdir(), "hunkyard-seeded-review-"));
	const previous = process.env.HUNKYARD_USER_CONFIG;
	process.env.HUNKYARD_USER_CONFIG = join(dir, "config.json");
	for (const item of benchmarkCases) {
		await writeFile(join(fixture.root, item.file), `${item.bug}\n`);
		await writeFile(join(fixture.root, `safe-${item.file}`), `${item.safe}\n`);
	}
	await fixture.git("add", ".");
	const snapshot = await captureStaged(fixture.root);
	const policy = await resolvePolicy(fixture.root);
	const target = await loadTarget(fixture.root);
	const store = createSqliteSessionStore(fixture.root);
	const service = (agent: ReviewAgent, overrides = {}) =>
		createReviewService({
			root: fixture.root,
			store,
			agent,
			captureStaged: async () => snapshot,
			resolvePolicy: async () => policy,
			loadTarget: async () => ({ ...target, ...overrides }),
			loadReviewOptions: async () => ReviewOptionsSchema.parse({}),
		});
	return {
		...fixture,
		snapshot,
		policy,
		target,
		store,
		service,
		dispose: async () => {
			if (previous === undefined) delete process.env.HUNKYARD_USER_CONFIG;
			else process.env.HUNKYARD_USER_CONFIG = previous;
			await fixture.dispose();
			await rm(dir, { recursive: true, force: true });
		},
	};
};
