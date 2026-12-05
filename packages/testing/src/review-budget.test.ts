import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createCorrectnessReviewer } from "@hunkyard/agents";
import { collectContext } from "@hunkyard/context";
import { createReviewService } from "@hunkyard/core";
import { ModelTargetSchema, ReviewOptionsSchema } from "@hunkyard/domain";
import { captureStaged } from "@hunkyard/git";
import { createSqliteSessionStore } from "@hunkyard/storage";
import { expect, test } from "vitest";
import { benchmarkFinding } from "./benchmark-cases";
import { createGitFixture } from "./git-fixture";
import { createSeededReviewFixture } from "./seeded-review-fixture";

test("malformed payloads fail visibly after bounded repair; repairs and transient retries share the run token budget", async () => {
	const fixture = await createSeededReviewFixture();
	try {
		let calls = 0;
		const broken = fixture.service(
			createCorrectnessReviewer({
				transport: async () => {
					calls++;
					return {
						message: {
							content: JSON.stringify({ findings: [{ ...benchmarkFinding(0), line: 999 }] }),
						},
					};
				},
			}),
		);
		const session = await broken.start({}, { retries: 2 });
		await broken.execute(session.id);
		expect(calls).toBe(2);
		expect((await broken.get(session.id))?.error).toContain("after one repair");
		expect((await broken.get(session.id))?.orchestration?.agents[0]?.status).toBe("failed");
		calls = 0;
		const limited = fixture.service(
			createCorrectnessReviewer({
				transport: async () => {
					calls++;
					throw new Error("Model endpoint unavailable");
				},
			}),
			{ maxReviewTokens: 10000 },
		);
		const limitedSession = await limited.start({}, { retries: 2 });
		await limited.execute(limitedSession.id);
		expect(calls).toBe(1);
		const result = await limited.get(limitedSession.id);
		expect(result?.error).toContain("Shared review token budget");
		expect(result?.orchestration?.reservedTokens).toBeLessThanOrEqual(10000);
		const repaired = fixture.service(
			createCorrectnessReviewer({
				transport: async () => {
					calls++;
					return { message: { content: "bad JSON" } };
				},
			}),
			{ maxReviewTokens: 10000 },
		);
		calls = 0;
		const repairSession = await repaired.start();
		await repaired.execute(repairSession.id);
		expect(calls).toBe(1);
		expect((await repaired.get(repairSession.id))?.error).toContain("token budget exhausted");
	} finally {
		await fixture.dispose();
	}
});

test("every route enforces local-only privacy and explicit hosted pricing/caps before dispatch; unknown usage remains unknown", async () => {
	const fixture = await createSeededReviewFixture();
	try {
		let calls = 0;
		const reviewer = createCorrectnessReviewer({
			transport: async () => {
				calls++;
				return {
					message: { content: '{"findings":[]}' },
					choices: [{ message: { content: '{"findings":[]}' } }],
				};
			},
			resolveSecret: async () => "synthetic-fixture-key",
		});
		const service = fixture.service(reviewer);
		await expect(
			service.start(
				{},
				{
					agentModels: { security: { provider: "openai", endpoint: "https://api.openai.com" } },
					profile: "standard",
				},
			),
		).rejects.toThrow("Local-only");
		await expect(service.start({}, { agentModels: { correctness: { endpoint: "http://example.com" } } })).rejects.toThrow("loopback");
		const hosted = fixture.service(reviewer, {
			provider: "openai",
			endpoint: "https://api.openai.com",
			privacy: "cloud-allowed",
			cloudConsent: true,
			approvedHostedOrigins: ["https://api.openai.com"],
		});
		const cap = await hosted.start({}, { maxCostUsd: 0 });
		await hosted.execute(cap.id);
		expect(calls).toBe(0);
		expect((await hosted.get(cap.id))?.error).toContain("explicit input/output pricing");
		const priced = await hosted.start({}, { maxCostUsd: 0, prices: { correctness: { inputPerMillion: 1, outputPerMillion: 1 } } });
		await hosted.execute(priced.id);
		expect(calls).toBe(0);
		expect((await hosted.get(priced.id))?.error).toContain("cost budget");
		const local = await service.start();
		await service.execute(local.id);
		expect((await service.get(local.id))?.orchestration?.usageComplete).toBe(false);
		expect(calls).toBe(1);
	} finally {
		await fixture.dispose();
	}
});

test("transient retry is bounded, repeat execution does not dispatch twice, and queued hosted routes recheck revoked consent", async () => {
	const fixture = await createSeededReviewFixture();
	try {
		let calls = 0;
		const retried = fixture.service(
			createCorrectnessReviewer({
				transport: async () => {
					calls++;
					if (calls === 1) throw new Error("Model endpoint returned HTTP 503.");
					return {
						message: { content: JSON.stringify({ findings: [benchmarkFinding(0)] }) },
						prompt_eval_count: 10,
						eval_count: 10,
					};
				},
			}),
		);
		const first = await retried.start({}, { retries: 1 });
		await Promise.all([retried.execute(first.id), retried.execute(first.id)]);
		expect(calls).toBe(2);
		const result = await retried.get(first.id);
		expect(result?.status).toBe("completed");
		expect(result?.orchestration?.agents[0]?.attempts).toBe(2);
		expect(result?.orchestration?.usageComplete).toBe(false);
		expect(result?.orchestration?.reservedTokens).toBeGreaterThan(10000);
		let consent = true;
		const target = {
			...fixture.target,
			privacy: "cloud-allowed" as const,
			cloudConsent: true,
			approvedHostedOrigins: ["https://api.openai.com"],
		};
		const service = createReviewService({
			root: fixture.root,
			store: fixture.store,
			captureStaged: async () => fixture.snapshot,
			resolvePolicy: async () => fixture.policy,
			loadTarget: async () => ({ ...target, cloudConsent: consent }),
			loadReviewOptions: async () => ReviewOptionsSchema.parse({}),
			agent: {
				review: async () => {
					calls++;
					return [];
				},
			},
		});
		const queued = await service.start(
			{},
			{
				profile: "standard",
				agentModels: { security: { provider: "openai", endpoint: "https://api.openai.com" } },
			},
		);
		consent = false;
		const before = calls;
		await service.execute(queued.id);
		expect(calls).toBe(before + 2);
		const denied = await service.get(queued.id);
		expect(denied?.status).toBe("failed");
		expect(denied?.error).toContain("revoked");
		expect(denied?.orchestration?.agents.find((entry) => entry.id === "security")?.attempts).toBe(1);
		expect(denied?.findings).toEqual([]);
	} finally {
		await fixture.dispose();
	}
});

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

test("a large change is trimmed to each reviewer share of the run budget instead of failing", async () => {
	const fixture = await createGitFixture();
	try {
		for (let index = 0; index < 40; index++)
			await writeFile(
				join(fixture.root, `module-${index}.ts`),
				`${Array.from({ length: 60 }, (_, line) => `export const value${index}_${line} = ${line};`).join("\n")}\n`,
			);
		await fixture.git("add", ".");
		const snapshot = await captureStaged(fixture.root);
		const reader = { entries: [], read: async () => null };
		const prompts: number[] = [];
		const service = createReviewService({
			root: fixture.root,
			store: createSqliteSessionStore(fixture.root),
			captureStaged: async () => snapshot,
			resolvePolicy: async () => policy,
			loadTarget: async () => target,
			loadReviewOptions: async () => ReviewOptionsSchema.parse({ profile: "quick" }),
			buildContext: (frozen, resolved, contextTarget) => collectContext(frozen, resolved, contextTarget, reader),
			agent: createCorrectnessReviewer({
				transport: async (_url, body) => {
					prompts.push(Buffer.byteLength(JSON.stringify(body)));
					return { message: { content: '{"findings":[]}' } };
				},
			}),
		});
		const session = await service.start({}, { profile: "quick" });
		await service.execute(session.id);
		const done = await createSqliteSessionStore(fixture.root).get(session.id);
		expect(done?.error).toBeUndefined();
		expect(done?.status).toBe("completed");
		expect(prompts).toHaveLength(1);
		expect(done?.orchestration?.reservedTokens).toBeLessThanOrEqual(done?.plan?.maxTokens ?? 0);
		expect(done?.context?.files.length).toBeLessThan(40);
		expect(done?.context?.omissions?.some((entry) => /input budget/.test(entry.reason))).toBe(true);
		await service.shutdown();
	} finally {
		await fixture.dispose();
	}
});
