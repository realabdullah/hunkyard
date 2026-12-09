import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createReviewPlan, createReviewService } from "@hunkyard/core";
import { ReviewOptionsSchema } from "@hunkyard/domain";
import { createFileSessionStore } from "@hunkyard/storage";
import { expect, test } from "vitest";
import { benchmarkCases, benchmarkFinding, scriptedReviewer } from "./benchmark-cases";
import { createSeededReviewFixture } from "./seeded-review-fixture";
import { stagedFinding, withStagedChange } from "./staged-change-fixture";

test("profiles route frozen model targets, dedup deterministically, persist attributions and preserve old runs", async () => {
	const fixture = await createSeededReviewFixture();
	try {
		const service = fixture.service(scriptedReviewer());
		const initial = await service.start(
			{},
			{ profile: "deep", verify: false, concurrency: 3, agentModels: { security: { model: "security-fixture" } } },
		);
		await expect(
			fixture.store.save({
				...initial,
				revision: initial.revision + 1,
				plan: createReviewPlan(fixture.target, { profile: "standard" }),
			}),
		).rejects.toThrow("Run input is immutable");
		await service.execute(initial.id);
		const result = await service.get(initial.id);
		expect(result?.status).toBe("completed");
		expect(result?.findings).toHaveLength(5);
		const shared = result?.findings.find((finding) => finding.file === "nullable.ts");
		expect(shared?.attributions?.map((entry) => entry.agent)).toEqual(["correctness", "security", "frontend", "architecture", "testing"]);
		expect(shared?.attributions?.[1]?.target.model).toBe("security-fixture");
		expect(result?.orchestration?.reportedInputTokens).toBe(500);
		expect(result?.orchestration?.reservedTokens).toBeGreaterThan(20000);
		expect((await service.events(initial.id, 0)).some((event) => event.data.message === "security: completed")).toBe(true);
		if (!result) throw new Error("Missing result");
		const { orchestration: _omitted, ...missingResults } = result;
		await expect(fixture.store.save({ ...missingResults, revision: result.revision + 1 })).rejects.toThrow("missing agent results");
		await service.rerun(initial.id, result.revision, { recapture: false, review: ReviewOptionsSchema.parse({ profile: "quick" }) });
		await service.execute(initial.id);
		const runs = await service.runs(initial.id);
		expect(runs.map((run) => run.findings.length)).toEqual([5, 1]);
		expect(runs[0]?.plan?.options.profile).toBe("deep");
		const exported = await service.export(initial.id, false);
		expect(JSON.stringify(exported)).toContain("security-fixture");
	} finally {
		await fixture.dispose();
	}
});

test("verifier removes unsupported candidates, cannot invent or change findings, and unrelated same-line defects remain separate", async () => {
	const fixture = await createSeededReviewFixture();
	try {
		const service = fixture.service(scriptedReviewer(true));
		const initial = await service.start({}, { profile: "standard", verify: true });
		await service.execute(initial.id);
		const result = await service.get(initial.id);
		expect(result?.status).toBe("completed");
		expect(result?.findings).toHaveLength(3);
		expect(result?.findings.every((finding) => finding.verified)).toBe(true);
		expect(result?.orchestration?.agents[0]?.findings).toHaveLength(2);
		const malicious = fixture.service({
			review: async ({ agentId }) =>
				agentId === "verifier"
					? [{ ...benchmarkFinding(0), explanation: "Invented replacement" }]
					: [benchmarkFinding(0), { ...benchmarkFinding(0), title: "Another defect", recommendation: "Another fix" }],
		});
		const second = await malicious.start({}, { verify: true });
		await malicious.execute(second.id);
		expect((await malicious.get(second.id))?.error).toContain("Verifier changed or invented");
		expect((await malicious.get(second.id))?.findings).toEqual([]);
		expect((await malicious.get(second.id))?.orchestration?.agents[0]?.findings).toHaveLength(2);
	} finally {
		await fixture.dispose();
	}
});

test("queued reviews obey priority, cancel without dispatch, and late completion cannot overwrite cancellation", async () => {
	const fixture = await createSeededReviewFixture();
	try {
		const order: string[] = [];
		let finish: (() => void) | undefined;
		const service = fixture.service({
			review: async ({ target }) => {
				order.push(target.model);
				if (target.model === "held")
					await new Promise<void>((resolve) => {
						finish = resolve;
					});
				return [benchmarkFinding(0)];
			},
		});
		const held = await service.start({}, { agentModels: { correctness: { model: "held" } } });
		const first = service.execute(held.id);
		await expect.poll(() => Boolean(finish)).toBe(true);
		const background = await service.start({}, { priority: "background", agentModels: { correctness: { model: "background" } } });
		const backgroundRun = service.execute(background.id);
		const cancelled = await service.start({}, { agentModels: { correctness: { model: "cancelled" } } });
		const cancelledRun = service.execute(cancelled.id);
		const interactive = await service.start({}, { agentModels: { correctness: { model: "interactive" } } });
		const interactiveRun = service.execute(interactive.id);
		await expect.poll(async () => (await service.get(interactive.id))?.status).toBe("queued");
		await service.cancel(cancelled.id);
		await service.cancel(held.id);
		finish?.();
		await Promise.all([first, backgroundRun, cancelledRun, interactiveRun]);
		expect(order).toEqual(["held", "interactive", "background"]);
		expect((await service.get(held.id))?.status).toBe("cancelled");
		expect((await service.get(held.id))?.findings).toEqual([]);
		expect((await service.get(cancelled.id))?.status).toBe("cancelled");
	} finally {
		await fixture.dispose();
	}
});

test("bounded specialist concurrency, timeout and source-budget failures cannot create a successful partial review", async () => {
	const fixture = await createSeededReviewFixture();
	try {
		let active = 0;
		let peak = 0;
		let arrivals = 0;
		let release: (() => void) | undefined;
		const overlap = new Promise<void>((resolve) => {
			release = resolve;
		});
		const service = fixture.service({
			review: async () => {
				active++;
				peak = Math.max(active, peak);
				arrivals++;
				if (arrivals <= 2) {
					if (arrivals === 2) release?.();
					await overlap;
				}
				active--;
				return [];
			},
		});
		const initial = await service.start({}, { profile: "deep", concurrency: 2 });
		await service.execute(initial.id);
		expect(peak).toBe(2);
		const timed = fixture.service(
			{
				review: async ({ signal }) =>
					new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("Timed out")), { once: true })),
			},
			{ timeoutMs: 100 },
		);
		const timeout = await timed.start();
		await timed.execute(timeout.id);
		expect((await timed.get(timeout.id))?.status).toBe("failed");
		const session = await service.get(initial.id);
		if (!session) throw new Error("Missing result");
		const budgeted = createReviewService({
			root: fixture.root,
			store: fixture.store,
			loadTarget: async () => fixture.target,
			loadReviewOptions: async () => ReviewOptionsSchema.parse({}),
			captureStaged: async () => fixture.snapshot,
			resolvePolicy: async () => fixture.policy,
			buildContext: async () => ({
				id: crypto.randomUUID(),
				snapshotId: fixture.snapshot.id,
				policyHash: fixture.policy.hash,
				promptVersion: "correctness-v1",
				files: [],
				excludedFiles: [],
				redacted: true,
				maxInputTokens: 1000,
				createdAt: new Date().toISOString(),
				entries: [],
			}),
			agent: { review: async () => [benchmarkFinding(0)] },
		});
		const omission = await budgeted.start();
		await budgeted.execute(omission.id);
		expect((await budgeted.get(omission.id))?.error).toContain("omitted");
		expect((await budgeted.get(omission.id))?.findings).toEqual([]);
		expect(await readFile(join(fixture.root, "nullable.ts"), "utf8")).toBe(`${benchmarkCases[0]?.bug}\n`);
	} finally {
		await fixture.dispose();
	}
});

test("cancellation is persistent and late completion cannot overwrite it; repeat execute is idempotent", async () => {
	await withStagedChange(async ({ root, snapshot, target, policy }) => {
		let finish: ((value: (typeof stagedFinding)[]) => void) | undefined;
		let started: (() => void) | undefined;
		const ready = new Promise<void>((resolve) => {
			started = resolve;
		});
		const service = createReviewService({
			root,
			store: createFileSessionStore(root),
			captureStaged: async () => snapshot,
			resolvePolicy: async () => policy,
			loadTarget: async () => target,
			agent: {
				review: async () => {
					started?.();
					return new Promise((resolve) => {
						finish = resolve;
					});
				},
			},
		});
		const session = await service.start();
		const running = service.execute(session.id);
		await ready;
		await service.cancel(session.id);
		finish?.([stagedFinding]);
		await running;
		await service.execute(session.id);
		expect((await service.get(session.id))?.status).toBe("cancelled");
		expect((await service.get(session.id))?.findings).toEqual([]);
		const second = await service.start();
		const secondRun = service.execute(second.id);
		await expect.poll(async () => (await service.get(second.id))?.status).toBe("running");
		await service.shutdown();
		finish?.([]);
		await secondRun;
		expect((await service.get(second.id))?.status).toBe("cancelled");
		expect((await service.get(second.id))?.error).toContain("shutdown");
	});
});
