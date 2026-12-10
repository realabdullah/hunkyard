import {
	assertCurrentAuthorization,
	excludedPath,
	type FindingDraft,
	type Orchestration,
	ReviewOutputSchema,
	type ReviewPlan,
	type ReviewSession,
	reviewRulePaths,
	type SnapshotToolExecutor,
	validateFindings,
} from "@hunkyard/domain";
import { citesOmittedSource } from "./cited-source";
import { calibrateConfidence } from "./confidence";
import { type CarriedDraft, type IncrementalPlan, planIncrementalReview } from "./incremental";
import { isIncludedByIncremental, runReviewPlan } from "./orchestration";
import { collectDismissedPrecedents, type DismissedPrecedent, precedentHints, type SuppressedRecord, suppressFindings } from "./precedents";
import type { ReviewContext } from "./review-context";

export type ReviewProgress = { message: string; orchestration?: Orchestration | undefined };
export type ExecuteOptions = { onProgress?: ((progress: ReviewProgress) => void) | undefined };

type ProgressReport = (message: string, orchestration?: Orchestration) => Promise<void>;

type Draft = FindingDraft & {
	attributions?: ReviewSession["findings"][number]["attributions"];
	verified?: boolean;
	votes?: number | undefined;
	carriedFrom?: CarriedDraft["carriedFrom"] | undefined;
};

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

const createProgressReporter =
	({ deps }: ReviewContext, session: ReviewSession, onProgress?: (progress: ReviewProgress) => void): ProgressReport =>
	async (message, orchestration) => {
		onProgress?.({ message, orchestration });
		if (session.runId && deps.store.progress) await deps.store.progress(session.id, session.runId, message);
	};

type ExecutionInputs = {
	context: ReviewContext;
	instructions: string[];
	tools: SnapshotToolExecutor | undefined;
	incremental: IncrementalPlan | null;
	precedents: DismissedPrecedent[];
	signal: AbortSignal;
	report: ProgressReport;
};

const runSingleReviewer = async (
	session: ReviewSession,
	{ context, instructions, tools, incremental, precedents, signal, report }: ExecutionInputs,
): Promise<{ drafts: Draft[]; suppressed: SuppressedRecord[] }> => {
	const carried: Draft[] = incremental?.carried ?? [];
	if (incremental && incremental.includeFiles.length === 0) return { drafts: carried, suppressed: [] };
	let usedTools = false;
	const allowed = incremental ? new Set(incremental.includeFiles) : null;
	const hints = allowed ? precedents.filter((entry) => allowed.has(entry.finding.file)) : precedents;
	const findings = await context.deps.agent.review({
		plugin: session.policy.plugin,
		snapshot: session.snapshot,
		instructions,
		context: session.context,
		...(session.diagnostics ? { diagnostics: session.diagnostics } : {}),
		...(incremental ? { incremental: { includeFiles: incremental.includeFiles, hunksByFile: incremental.hunksByFile } } : {}),
		...(hints.length ? { pastDismissals: precedentHints(hints) } : {}),
		tools,
		onToolCall: () => {
			usedTools = true;
		},
		target: session.target,
		exclusions: session.policy.exclusions,
		signal,
		onProgress: (progress) => report(`${progress.stage} (attempt ${progress.attempt})`),
	});
	const validated = validateFindings(session.snapshot, ReviewOutputSchema.parse({ findings }).findings);
	const fresh = incremental ? validated.filter((finding) => isIncludedByIncremental(finding, incremental, session.snapshot)) : validated;
	const calibrated = fresh.map((finding) => ({
		...finding,
		...calibrateConfidence(finding, { verified: false, agreeingAgents: 1, usedTools }),
	}));
	const { kept, suppressed } = suppressFindings(session.snapshot, calibrated, precedents);
	return { drafts: [...carried, ...kept], suppressed };
};

const runPlannedReviewers = async (
	session: ReviewSession & { plan: ReviewPlan },
	{ context, instructions, tools, incremental, precedents, signal, report }: ExecutionInputs,
): Promise<{ drafts: Draft[]; suppressed: SuppressedRecord[] }> => {
	const { deps } = context;
	let suppressed: SuppressedRecord[] = [];
	const drafts = await runReviewPlan({
		session,
		agent: deps.agent,
		instructions,
		tools,
		incremental,
		precedents,
		onSuppressed: (items) => {
			suppressed = items;
		},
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
				await report(message, orchestration);
			}),
	});
	return { drafts, suppressed };
};

const reviewDrafts = async (
	context: ReviewContext,
	session: ReviewSession,
	signal: AbortSignal,
	onProgress?: (progress: ReviewProgress) => void,
): Promise<{ drafts: Draft[]; suppressed: SuppressedRecord[]; incremental: ReviewSession["incremental"] }> => {
	const { deps } = context;
	const currentTarget = await deps.loadTarget(deps.root);
	assertCurrentAuthorization(session.target, currentTarget);
	const files = reviewRulePaths(session.snapshot, session.context?.files ?? session.snapshot.files);
	const instructions = deps.prepareInstructions ? deps.prepareInstructions(session.policy, files) : session.instructions;
	const tools = deps.createSnapshotTools ? await deps.createSnapshotTools(session.snapshot, session.policy.exclusions) : undefined;
	const runs = deps.store.runs ? await deps.store.runs(session.id) : [];
	const incremental = planIncrementalReview(runs, session);
	const precedents = await collectDismissedPrecedents(deps.store, session);
	const inputs: ExecutionInputs = {
		context,
		instructions,
		tools,
		incremental,
		precedents,
		signal,
		report: createProgressReporter(context, session, onProgress),
	};
	const { plan } = session;
	const result = plan ? await runPlannedReviewers({ ...session, plan }, inputs) : await runSingleReviewer(session, inputs);
	if (result.drafts.some((finding) => citesOmittedSource(session, finding))) throw new Error("Model cited a source omitted by the context budget.");
	if (result.drafts.some((finding) => excludedPath(finding.file, session.policy.exclusions))) throw new Error("Model cited an excluded source.");
	const incrementalMeta = incremental ? { carriedCount: incremental.carried.length, skippedFiles: incremental.skippedFiles } : undefined;
	return { ...result, incremental: incrementalMeta };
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

export const createReviewExecutor = (context: ReviewContext) => async (id: string, options?: ExecuteOptions) => {
	context.writable();
	const session = await claimQueuedSession(context, id);
	if (!session) return;
	const controller = context.controllers.get(id);
	if (!controller) return;
	try {
		const result = await reviewDrafts(context, session, controller.signal, options?.onProgress);
		await finishRun(context, session, (current) => {
			current.findings = result.drafts.map((finding) => storedFinding(session, finding));
			if (result.suppressed.length) current.suppressedFindings = result.suppressed;
			if (result.incremental) current.incremental = result.incremental;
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
