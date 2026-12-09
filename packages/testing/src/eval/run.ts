import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCorrectnessReviewer, type SecretResolver } from "@hunkyard/agents";
import { loadProviderSecret } from "@hunkyard/context";
import { createReviewService } from "@hunkyard/core";
import { type ModelTarget, ReviewOptionsSchema, type ReviewSession } from "@hunkyard/domain";
import { captureSnapshot } from "@hunkyard/git";
import { buildFrozenContext, createFrozenSnapshotTools } from "@hunkyard/server/context";
import { createSqliteSessionStore } from "@hunkyard/storage";
import { caseRepoPath } from "./fetch";
import type { RubricJudge } from "./judge";
import type { EvalCase } from "./manifest";
import { type CaseResult, type EvalFinding, type JudgeVerdict, locationHits } from "./scoring";

export type EvalRunOptions = {
	cache: string;
	target: (item: EvalCase) => ModelTarget;
	profile: "quick" | "standard" | "deep";
	verify: boolean;
	judge?: RubricJudge | undefined;
	resolveSecret?: SecretResolver | undefined;
};

const bundle = { version: 1 as const, instructions: [], sources: [], exclusions: [] };
const emptyPolicy = { ...bundle, hash: createHash("sha256").update(JSON.stringify(bundle)).digest("hex") };

const judgeHits = async (item: EvalCase, findings: EvalFinding[], hits: number[], judge: RubricJudge | undefined) => {
	if (!judge || item.kind === "clean" || !hits.length) return { verdicts: [] as JudgeVerdict[] };
	try {
		const verdicts: JudgeVerdict[] = [];
		for (const index of hits) {
			const finding = findings[index];
			if (finding) verdicts.push(await judge(item.bug, finding, AbortSignal.timeout(600_000)));
		}
		return { verdicts };
	} catch (error) {
		return { verdicts: [] as JudgeVerdict[], error: `Judge failed: ${error instanceof Error ? error.message : String(error)}` };
	}
};

const reviewCase = async (item: EvalCase, options: EvalRunOptions, storeRoot: string) => {
	const root = caseRepoPath(options.cache, item);
	const target = options.target(item);
	const service = createReviewService({
		root,
		store: createSqliteSessionStore(storeRoot),
		captureStaged: () => Promise.reject(new Error("Eval runs capture a pinned commit range only.")),
		capture: captureSnapshot,
		buildContext: (snapshot, policy, contextTarget, previous) => buildFrozenContext(snapshot, policy, contextTarget, previous),
		createSnapshotTools: createFrozenSnapshotTools,
		resolvePolicy: async () => emptyPolicy,
		loadTarget: async () => target,
		loadReviewOptions: async () => ReviewOptionsSchema.parse({ profile: options.profile, verify: options.verify, retries: 2 }),
		agent: createCorrectnessReviewer({
			resolveSecret: options.resolveSecret ?? ((route) => loadProviderSecret(root, route.provider)),
		}),
	});
	try {
		const session = await service.start(
			{ kind: "commit-range", from: item.parent, to: item.commit },
			{ profile: options.profile, verify: options.verify, retries: 2 },
		);
		await service.execute(session.id);
		const result = await service.get(session.id);
		if (!result) throw new Error("Missing eval run.");
		return result;
	} finally {
		await service.shutdown();
	}
};

const toResult = async (item: EvalCase, options: EvalRunOptions, session: ReviewSession, wallMs: number): Promise<CaseResult> => {
	const findings: EvalFinding[] = session.findings.map(({ file, line, side, title, explanation }) => ({ file, line, side, title, explanation }));
	const hits = locationHits(findings, item);
	const judged = await judgeHits(item, findings, hits, options.judge);
	const usage = session.orchestration;
	return {
		caseId: item.id,
		kind: item.kind,
		language: item.language,
		profile: `${options.profile}${options.verify ? "+verify" : ""}`,
		status: session.status,
		findings,
		locationHits: hits,
		verdicts: judged.verdicts,
		changedLines: item.changedLines,
		inputTokens: usage?.reportedInputTokens ?? 0,
		outputTokens: usage?.reportedOutputTokens ?? 0,
		costUsd: usage?.estimatedCostUsd ?? 0,
		costComplete: usage?.costComplete ?? false,
		wallMs,
		error: [session.error, judged.error].filter(Boolean).join("; ") || undefined,
	};
};

const failedResult = (item: EvalCase, options: EvalRunOptions, error: unknown, wallMs: number): CaseResult => ({
	caseId: item.id,
	kind: item.kind,
	language: item.language,
	profile: `${options.profile}${options.verify ? "+verify" : ""}`,
	status: "failed",
	findings: [],
	locationHits: [],
	verdicts: [],
	changedLines: item.changedLines,
	inputTokens: 0,
	outputTokens: 0,
	costUsd: 0,
	costComplete: false,
	wallMs,
	error: error instanceof Error ? error.message : String(error),
});

export const runEvalCase = async (item: EvalCase, options: EvalRunOptions): Promise<CaseResult> => {
	const storeRoot = await mkdtemp(join(tmpdir(), "hunkyard-eval-store-"));
	const started = performance.now();
	try {
		const session = await reviewCase(item, options, storeRoot);
		return await toResult(item, options, session, Math.round(performance.now() - started));
	} catch (error) {
		return failedResult(item, options, error, Math.round(performance.now() - started));
	} finally {
		await rm(storeRoot, { recursive: true, force: true });
	}
};
