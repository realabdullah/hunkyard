import type { ReviewSession } from "@hunkyard/domain";
import { captureGitHub } from "./pull-request";
import type { ReviewContext } from "./review-context";
import { prepareReviewInput } from "./review-input";
import { assertIdle } from "./start-review";

export type RerunOptions = { recapture?: boolean; review?: unknown; paths?: string[] | undefined; allowGitHub?: boolean };

const refreshPullRequest = async ({ deps }: ReviewContext, previous: ReviewSession, allowGitHub: boolean) => {
	const pr = previous.snapshot.pullRequest;
	if (!pr) return undefined;
	const { exclusions } = await deps.resolvePolicy(deps.root);
	return captureGitHub(deps, { repository: pr.repository, number: pr.number, allowGitHub }, exclusions);
};

const pluginOrSharedPolicy = (session: ReviewSession) => {
	const { policy } = session;
	if (policy.plugin || policy.sources.some((source) => source.format === "shareable-policy-v1")) return policy;
	return undefined;
};

const recaptureRequest = (previous: ReviewSession, paths: string[] | undefined) => {
	const request = previous.snapshot.capture ?? { kind: previous.snapshot.scope };
	return paths ? { ...request, paths } : request;
};

const loadPreviousRun = async (context: ReviewContext, id: string, revision: number) => {
	const { deps } = context;
	await assertIdle(context);
	if (context.controllers.has(id)) throw new Error("The cancelled review is still stopping. Retry shortly.");
	if (!deps.store.runs) throw new Error("Durable run storage is required to reopen a session.");
	const previous = await deps.store.get(id);
	if (!previous) return null;
	if (previous.revision !== revision) throw new Error("Session revision conflict. Reload before changing it.");
	return previous;
};

const rerun = async (
	context: ReviewContext,
	acceptedRules: (id: string) => Promise<string[]>,
	id: string,
	revision: number,
	options: RerunOptions,
) => {
	const { recapture = false, review, paths, allowGitHub = false } = options;
	const previous = await loadPreviousRun(context, id, revision);
	if (!previous) return null;
	if (previous.snapshot.pullRequest && recapture && paths?.length) throw new Error("Targeted PR refresh is unsupported; refresh the full PR.");
	const refreshed = recapture ? await refreshPullRequest(context, previous, allowGitHub) : undefined;
	const input = await prepareReviewInput(context.deps, {
		snapshot: recapture ? refreshed : previous.snapshot,
		request: recaptureRequest(previous, paths),
		previousContext: recapture ? undefined : previous.context,
		reviewOptions: review ?? previous.plan?.options,
		rules: await acceptedRules(id),
		frozenPolicy: recapture ? undefined : pluginOrSharedPolicy(previous),
		diagnostics: recapture ? null : (previous.diagnostics ?? null),
	});
	const session: ReviewSession = {
		version: 2,
		id: previous.id,
		revision: previous.revision + 1,
		createdAt: previous.createdAt,
		...input,
	};
	await context.deps.store.save(session);
	return session;
};

export const rerunReview = (
	context: ReviewContext,
	acceptedRules: (id: string) => Promise<string[]>,
	id: string,
	revision: number,
	options: RerunOptions = {},
) => context.serial(() => rerun(context, acceptedRules, id, revision, options));
