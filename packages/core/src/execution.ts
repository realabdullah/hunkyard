import {
	assertCurrentAuthorization,
	excludedPath,
	type FindingDraft,
	ReviewOutputSchema,
	type ReviewPlan,
	type ReviewSession,
	reviewRulePaths,
	type SnapshotToolExecutor,
	validateFindings,
} from "@hunkyard/domain";
import { citesOmittedSource } from "./cited-source";
import { calibrateConfidence } from "./confidence";
import { runReviewPlan } from "./orchestration";
import type { ReviewContext } from "./review-context";

type Draft = FindingDraft & { attributions?: ReviewSession["findings"][number]["attributions"]; verified?: boolean };

const claimQueuedSession = (context: ReviewContext, id: string) =>
	context.serial(async () => {
		const { deps, controllers } = context;
		const session = await deps.store.get(id);
		if (session?.status !== "queued") return null;
		if (controllers.size >= (session.target.maxConcurrency ?? 1)) throw new Error("The configured review concurrency limit is reached.");
		controllers.set(id, new AbortController());
		session.status = "running";
		session.state = "reviewing";
		session.startedAt = new Date().toISOString();
		try {
			await context.save(session);
		} catch (error) {
			controllers.delete(id);
			throw error;
		}
		return session;
	});

const runningSession = async ({ deps }: ReviewContext, session: ReviewSession) => {
	const current = await deps.store.get(session.id);
	if (current?.status !== "running" || current.runId !== session.runId) return null;
	return current;
};

const finishRun = (context: ReviewContext, session: ReviewSession, update: (current: ReviewSession) => void) =>
	context.serial(async () => {
		const current = await runningSession(context, session);
		if (!current) return;
		update(current);
		current.state = "interactive";
		current.completedAt = new Date().toISOString();
		await context.save(current);
	});

const recordProgress = async ({ deps }: ReviewContext, session: ReviewSession, message: string) => {
	if (session.runId && deps.store.progress) await deps.store.progress(session.id, session.runId, message);
};

const runSingleReviewer = async (
	context: ReviewContext,
	session: ReviewSession,
	instructions: string[],
	tools: SnapshotToolExecutor | undefined,
	signal: AbortSignal,
) => {
	let usedTools = false;
	const findings = await context.deps.agent.review({
		plugin: session.policy.plugin,
		snapshot: session.snapshot,
		instructions,
		context: session.context,
		tools,
		onToolCall: () => {
			usedTools = true;
		},
		target: session.target,
		exclusions: session.policy.exclusions,
		signal,
		onProgress: (progress) => recordProgress(context, session, `${progress.stage} (attempt ${progress.attempt})`),
	});
	return validateFindings(session.snapshot, ReviewOutputSchema.parse({ findings }).findings).map((finding) => ({
		...finding,
		...calibrateConfidence(finding, { verified: false, agreeingAgents: 1, usedTools }),
	}));
};

const runPlannedReviewers = (
	context: ReviewContext,
	session: ReviewSession & { plan: ReviewPlan },
	instructions: string[],
	tools: SnapshotToolExecutor | undefined,
	signal: AbortSignal,
): Promise<Draft[]> => {
	const { deps } = context;
	return runReviewPlan({
		session,
		agent: deps.agent,
		instructions,
		tools,
		signal,
		authorize: async (route) => {
			const current = await deps.loadTarget(deps.root);
			assertCurrentAuthorization(route, current);
		},
		changed: (orchestration, message) =>
			context.serial(async () => {
				const current = await runningSession(context, session);
				if (!current) return;
				current.orchestration = orchestration;
				await context.save(current);
				await recordProgress(context, session, message);
			}),
	});
};

const reviewDrafts = async (context: ReviewContext, session: ReviewSession, signal: AbortSignal): Promise<Draft[]> => {
	const { deps } = context;
	const currentTarget = await deps.loadTarget(deps.root);
	assertCurrentAuthorization(session.target, currentTarget);
	const files = reviewRulePaths(session.snapshot, session.context?.files ?? session.snapshot.files);
	const instructions = deps.prepareInstructions ? deps.prepareInstructions(session.policy, files) : session.instructions;
	const tools = deps.createSnapshotTools ? await deps.createSnapshotTools(session.snapshot, session.policy.exclusions) : undefined;
	const { plan } = session;
	const drafts = plan
		? await runPlannedReviewers(context, { ...session, plan }, instructions, tools, signal)
		: await runSingleReviewer(context, session, instructions, tools, signal);
	if (drafts.some((finding) => citesOmittedSource(session, finding))) throw new Error("Model cited a source omitted by the context budget.");
	if (drafts.some((finding) => excludedPath(finding.file, session.policy.exclusions))) throw new Error("Model cited an excluded source.");
	return drafts;
};

const storedFinding = (session: ReviewSession, finding: Draft): ReviewSession["findings"][number] => {
	const contributor = finding.attributions?.[0]?.target ?? session.target;
	const fileRule = session.policy.fileRules?.find((rule) => rule.path === finding.file);
	return {
		...finding,
		id: globalThis.crypto.randomUUID(),
		status: "open",
		snapshotId: session.snapshot.id,
		model: contributor.model,
		provider: contributor.provider,
		policyHash: session.policy.hash,
		promptVersion: session.plan ? "specialists-v2" : "correctness-v2",
		ruleRefs: fileRule?.sourcePaths ?? session.policy.sources.map((source) => source.path),
		...(session.runId ? { runId: session.runId } : {}),
		...(session.context ? { contextManifestId: session.context.id } : {}),
	};
};

export const createReviewExecutor = (context: ReviewContext) => async (id: string) => {
	context.writable();
	const session = await claimQueuedSession(context, id);
	if (!session) return;
	const controller = context.controllers.get(id);
	if (!controller) return;
	try {
		const drafts = await reviewDrafts(context, session, controller.signal);
		await finishRun(context, session, (current) => {
			current.findings = drafts.map((finding) => storedFinding(session, finding));
			current.status = "completed";
		});
	} catch (error) {
		const message = error instanceof Error ? error.message : "Review failed.";
		await finishRun(context, session, (current) => {
			current.status = controller.signal.aborted ? "cancelled" : "failed";
			current.error = controller.signal.aborted ? "Review cancelled." : message;
		});
	} finally {
		context.controllers.delete(id);
	}
};
