import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createReviewPlan, createReviewService } from "@hunkyard/core";
import { ModelTargetSchema, ReviewOptionsSchema, WorkflowSchema } from "@hunkyard/domain";
import { captureStaged } from "@hunkyard/git";
import { createSqliteSessionStore } from "@hunkyard/storage";
import { frozenFindingSource } from "hunkyard-vscode/bridge";
import { expect, test } from "vitest";
import { benchmarkCases, benchmarkFinding } from "./benchmark-cases";
import { createGitFixture } from "./git-fixture";

const target = ModelTargetSchema.parse({ repository: "fixture", cloudConsent: false });
const policy = {
	version: 1 as const,
	instructions: [],
	sources: [],
	exclusions: [],
	hash: createHash("sha256")
		.update(JSON.stringify({ version: 1, instructions: [], sources: [], exclusions: [] }))
		.digest("hex"),
};
const graph = {
	version: 1,
	nodes: [
		{ agent: "security", after: ["correctness"] },
		{ agent: "correctness", after: [] },
		{ agent: "verifier", after: ["correctness", "security"] },
	],
};

test("workflow validates dependencies and preserves ordered, budgeted, immutable execution across reopen", async () => {
	for (const nodes of [
		[{ agent: "correctness", after: ["security"] }],
		[{ agent: "correctness", after: ["correctness"] }],
		[{ agent: "correctness" }, { agent: "correctness" }],
		[
			{ agent: "correctness", after: ["security"] },
			{ agent: "security", after: ["correctness"] },
		],
		[{ agent: "correctness" }, { agent: "verifier" }],
	])
		expect(() => WorkflowSchema.parse({ version: 1, nodes })).toThrow();
	expect(() => createReviewPlan(target, { workflow: graph })).toThrow(/verify/);
	expect(() =>
		createReviewPlan(target, {
			workflow: graph,
			verify: true,
			agentModels: { security: { provider: "openai", endpoint: "https://api.openai.com" } },
		}),
	).toThrow(/Local-only/);
	const fixture = await createGitFixture();
	try {
		await writeFile(join(fixture.root, "nullable.ts"), `${benchmarkCases[0]?.bug}\n`);
		await fixture.git("add", ".");
		const snapshot = await captureStaged(fixture.root);
		const store = createSqliteSessionStore(fixture.root);
		const calls: string[] = [];
		const service = createReviewService({
			root: fixture.root,
			store,
			captureStaged: async () => snapshot,
			resolvePolicy: async () => policy,
			loadTarget: async () => target,
			loadReviewOptions: async () => ReviewOptionsSchema.parse({}),
			agent: {
				review: async (input) => {
					calls.push(input.agentId ?? "");
					input.reserve?.(10, 10);
					input.onUsage?.(10, 10);
					return input.candidates ?? [benchmarkFinding(0)];
				},
			},
		});
		const session = await service.start({}, { workflow: graph, verify: true, concurrency: 3, tokenBudget: 512 });
		await service.execute(session.id);
		const reopened = await createSqliteSessionStore(fixture.root).get(session.id);
		expect(reopened?.status).toBe("completed");
		expect(calls).toEqual(["correctness", "security", "verifier"]);
		expect(reopened?.plan?.options.workflow).toEqual(graph);
		expect(reopened?.orchestration?.reservedTokens).toBe(60);
		expect(reopened?.findings).toHaveLength(1);
		if (!reopened) throw new Error("Missing result");
		expect(frozenFindingSource(reopened, reopened.findings[0]?.id ?? "").text).toContain(benchmarkCases[0]?.bug);
		await service.rerun(session.id, reopened.revision, { recapture: false });
		await service.execute(session.id);
		expect(await store.runs(session.id)).toHaveLength(2);
		expect(calls).toEqual(["correctness", "security", "verifier", "correctness", "security", "verifier"]);
		await service.shutdown();
	} finally {
		await fixture.dispose();
	}
});

test("a failed workflow prerequisite cancels dependents without invoking them", async () => {
	const fixture = await createGitFixture();
	try {
		await writeFile(join(fixture.root, "example.ts"), "export const value = 2;\n");
		await fixture.git("add", ".");
		const snapshot = await captureStaged(fixture.root);
		const calls: string[] = [];
		const service = createReviewService({
			root: fixture.root,
			store: createSqliteSessionStore(fixture.root),
			captureStaged: async () => snapshot,
			resolvePolicy: async () => policy,
			loadTarget: async () => target,
			loadReviewOptions: async () => ReviewOptionsSchema.parse({}),
			agent: {
				review: async (input) => {
					calls.push(input.agentId ?? "");
					throw new Error("Invalid payload");
				},
			},
		});
		const session = await service.start({}, { workflow: graph, verify: true });
		await service.execute(session.id);
		const result = await service.get(session.id);
		expect(result?.status).toBe("failed");
		expect(calls).toEqual(["correctness"]);
		expect(result?.orchestration?.agents.filter((entry) => entry.id !== "correctness").every((entry) => entry.status === "cancelled")).toBe(true);
		await service.shutdown();
	} finally {
		await fixture.dispose();
	}
});
