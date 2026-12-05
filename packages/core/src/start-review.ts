import type { ReviewSession } from "@hunkyard/domain";
import { captureGitHub } from "./pull-request";
import type { ReviewContext } from "./review-context";
import { captureSnapshot, changedPaths, prepareReviewInput } from "./review-input";
import { createReviewPlan } from "./review-plan";

export const assertIdle = async ({ deps, controllers, writable }: ReviewContext) => {
	writable();
	const target = await deps.loadTarget(deps.root);
	const active = (await deps.store.list()).filter((session) => ["queued", "running"].includes(session.status)).length;
	if (deps.loadReviewOptions) {
		if (active >= 32) throw new Error("Review queue is full (32 active or queued sessions). Wait or cancel a review.");
		return;
	}
	if (Math.max(active, controllers.size) >= (target.maxConcurrency ?? 1))
		throw new Error("A review is already active. Wait or cancel an interrupted review.");
};

const saveNewSession = async ({ deps }: ReviewContext, input: Awaited<ReturnType<typeof prepareReviewInput>>) => {
	const session: ReviewSession = {
		version: 2,
		revision: 0,
		id: globalThis.crypto.randomUUID(),
		...input,
		createdAt: new Date().toISOString(),
	};
	await deps.store.save(session);
	return session;
};

export const planReview = async ({ deps }: ReviewContext, options?: unknown) => {
	const target = await deps.loadTarget(deps.root);
	return createReviewPlan(target, options ?? (deps.loadReviewOptions ? await deps.loadReviewOptions(deps.root) : {}));
};

export const startReview = (context: ReviewContext, request: unknown, reviewOptions?: unknown) =>
	context.serial(async () => {
		await assertIdle(context);
		return saveNewSession(context, await prepareReviewInput(context.deps, { request, reviewOptions }));
	});

export const startPullRequestReview = (context: ReviewContext, request: unknown, reviewOptions?: unknown) =>
	context.serial(async () => {
		await assertIdle(context);
		const { deps } = context;
		const policy = await deps.resolvePolicy(deps.root);
		const snapshot = await captureGitHub(deps, request, policy.exclusions);
		return saveNewSession(context, await prepareReviewInput(deps, { snapshot, reviewOptions }));
	});

/** Freezes a local snapshot for the developer to read; no context builder, agent or provider is involved. */
export const startWalkthrough = (context: ReviewContext, request: unknown) =>
	context.serial(async (): Promise<ReviewSession> => {
		context.writable();
		const { deps } = context;
		const target = await deps.loadTarget(deps.root);
		const initialPolicy = await deps.resolvePolicy(deps.root);
		const snapshot = await captureSnapshot(deps, request, initialPolicy.exclusions);
		const policy = await deps.resolvePolicy(deps.root, changedPaths(snapshot));
		const now = new Date().toISOString();
		const session: ReviewSession = {
			version: 2,
			revision: 0,
			id: globalThis.crypto.randomUUID(),
			runId: globalThis.crypto.randomUUID(),
			state: "interactive",
			status: "completed",
			walkthroughOnly: true,
			snapshot,
			target,
			policy,
			findings: [],
			instructions: policy.instructions,
			createdAt: now,
			completedAt: now,
		};
		await deps.store.save(session);
		return session;
	});
