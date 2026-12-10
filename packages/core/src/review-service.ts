import { cancelReview, shutdownReviews } from "./cancel-review";
import { createReviewExecutor, type ExecuteOptions } from "./execution";
import { createInteractionService } from "./interaction";
import type { ReviewServiceDependencies } from "./ports";
import { createPullRequestService } from "./pull-request";
import { type RerunOptions, rerunReview } from "./rerun-review";
import { createReviewContext } from "./review-context";
import { createSessionHistory } from "./session-history";
import { planReview, startPullRequestReview, startReview, startWalkthrough } from "./start-review";

export const createReviewService = (deps: ReviewServiceDependencies) => {
	const context = createReviewContext(deps);
	const interaction = createInteractionService(deps, context.writable);
	const runSession = createReviewExecutor(context);
	const acceptedRules = async (id: string) => {
		const state = await interaction.read(id);
		return state.rules.filter((rule) => rule.status === "accepted").map((rule) => rule.text);
	};
	const execute = async (id: string, options?: ExecuteOptions) => {
		context.writable();
		const session = await deps.store.get(id);
		if (session?.status !== "queued") return;
		return context.queue.add(id, session.plan?.options.priority ?? "interactive", session.target.maxConcurrency ?? 1, async () => {
			await runSession(id, options);
			await interaction.reconcile(id);
		});
	};
	return {
		interaction,
		github: createPullRequestService(deps, context),
		plan: (options?: unknown) => planReview(context, options),
		start: (request: unknown = {}, options?: unknown) => startReview(context, request, options),
		startPullRequest: (request: unknown, options?: unknown) => startPullRequestReview(context, request, options),
		walk: (request: unknown = {}) => startWalkthrough(context, request),
		rerun: (id: string, revision: number, options?: RerunOptions) => rerunReview(context, acceptedRules, id, revision, options),
		execute,
		cancel: (id: string) => cancelReview(context, id),
		shutdown: () => shutdownReviews(context, interaction.shutdown),
		...createSessionHistory(context),
	};
};
