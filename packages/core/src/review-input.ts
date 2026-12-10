import {
	type ContextManifest,
	countRedactions,
	type DiagnosticsBundle,
	diffSections,
	excludedPath,
	filterDiagnosticsBundle,
	isHostedProvider,
	type ModelTarget,
	normalizeDiagnosticsBundle,
	type ParsedDiagnosticSource,
	type ReviewPlan,
	type ReviewPolicyBundle,
	type ReviewSession,
	type ReviewSnapshot,
} from "@hunkyard/domain";
import type { ReviewServiceDependencies } from "./ports";
import { createReviewPlan } from "./review-plan";

export const changedPaths = (snapshot: ReviewSnapshot) =>
	snapshot.changes.flatMap((change) => [change.oldPath, change.newPath]).filter((path): path is string => path !== null);

const withRedactions = (context: ContextManifest, snapshot: ReviewSnapshot): ContextManifest => {
	const redactions = diffSections(snapshot)
		.map((section) => ({ path: section.newPath ?? section.oldPath ?? "", count: countRedactions(section.text) }))
		.filter((entry) => entry.count > 0 && context.files.includes(entry.path));
	return redactions.length ? { ...context, redactions } : context;
};

export const captureSnapshot = (deps: ReviewServiceDependencies, request: unknown, exclusions: string[]) =>
	deps.capture ? deps.capture(deps.root, request, exclusions) : deps.captureStaged(deps.root);

const assertHostedConsent = (target: ModelTarget) => {
	if (!isHostedProvider(target.provider)) return;
	if (target.privacy === "local-only" || !target.cloudConsent)
		throw new Error("Hosted review requires cloud-allowed mode and explicit repository consent.");
};

const contextTarget = (target: ModelTarget, plan: ReviewPlan | undefined): ModelTarget => {
	if (!plan) return target;
	return {
		...target,
		contextWindow: Math.min(...plan.agents.map((route) => route.target.contextWindow ?? 128000)),
		maxTokens: Math.max(...plan.agents.map((route) => route.target.maxTokens)),
		// Every reviewer sends the same context, so each first request must fit its share of the run budget.
		maxReviewTokens: Math.min(target.maxReviewTokens ?? 400000, Math.floor(plan.maxTokens / plan.agents.length)),
	};
};

const unbudgetedContext = (snapshot: ReviewSnapshot, policy: ReviewPolicyBundle, target: ModelTarget): ContextManifest => {
	const excludedFiles = snapshot.changes
		.filter((change) => excludedPath(change.oldPath, policy.exclusions) || excludedPath(change.newPath, policy.exclusions))
		.map((change) => change.newPath ?? change.oldPath)
		.filter((path): path is string => path !== null);
	return {
		id: globalThis.crypto.randomUUID(),
		snapshotId: snapshot.id,
		policyHash: policy.hash,
		promptVersion: "correctness-v2",
		files: snapshot.files.filter((file) => !excludedFiles.includes(file)),
		excludedFiles,
		redacted: true,
		maxInputTokens: Math.max(1, (target.contextWindow ?? 128000) - target.maxTokens),
		createdAt: new Date().toISOString(),
	};
};

const resolveDiagnostics = (
	input: readonly ParsedDiagnosticSource[] | DiagnosticsBundle | null | undefined,
	snapshot: ReviewSnapshot,
	exclusions: readonly string[],
): DiagnosticsBundle | undefined => {
	if (!input) return undefined;
	if (!("version" in input)) return input.length ? normalizeDiagnosticsBundle(input, { exclusions, snapshotFiles: snapshot.files }) : undefined;
	return filterDiagnosticsBundle(input, { exclusions, snapshotFiles: snapshot.files });
};

export const prepareReviewInput = async (
	deps: ReviewServiceDependencies,
	{
		snapshot,
		request = {},
		previousContext,
		reviewOptions,
		rules = [],
		frozenPolicy,
		diagnostics,
	}: {
		snapshot?: ReviewSnapshot | undefined;
		request?: unknown;
		previousContext?: ContextManifest | undefined;
		reviewOptions?: unknown;
		rules?: string[];
		frozenPolicy?: ReviewPolicyBundle | undefined;
		diagnostics?: readonly ParsedDiagnosticSource[] | DiagnosticsBundle | null | undefined;
	} = {},
): Promise<Omit<ReviewSession, "version" | "revision" | "id" | "createdAt">> => {
	const { root } = deps;
	const target = await deps.loadTarget(root);
	assertHostedConsent(target);
	const initialPolicy = await deps.resolvePolicy(root);
	const frozen = snapshot ?? (await captureSnapshot(deps, request, initialPolicy.exclusions));
	const plan = deps.loadReviewOptions ? createReviewPlan(target, reviewOptions ?? (await deps.loadReviewOptions(root)), frozen) : undefined;
	const resolvedPolicy = frozenPolicy ?? (await deps.resolvePolicy(root, changedPaths(frozen)));
	const policy = rules.length && deps.applySessionRules ? deps.applySessionRules(resolvedPolicy, rules) : resolvedPolicy;
	const rawDiagnostics = diagnostics === null ? undefined : (diagnostics ?? deps.diagnostics);
	const frozenDiagnostics = resolveDiagnostics(rawDiagnostics, frozen, policy.exclusions);
	const context = deps.buildContext
		? await deps.buildContext(frozen, policy, contextTarget(target, plan), previousContext, frozenDiagnostics)
		: unbudgetedContext(frozen, policy, target);
	return {
		runId: globalThis.crypto.randomUUID(),
		state: "ready",
		status: "queued",
		snapshot: frozen,
		target,
		...(plan ? { plan } : {}),
		policy,
		findings: [],
		instructions: policy.instructions,
		context: withRedactions(context, frozen),
		...(frozenDiagnostics ? { diagnostics: frozenDiagnostics } : {}),
	};
};
