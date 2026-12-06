import {
	type CaptureRequest,
	GithubRepositoryResponseSchema,
	HealthResponseSchema,
	type PullRequestRequest,
	type ReviewOptions,
	ReviewPlanSchema,
	SessionSchema,
	SessionSummarySchema,
} from "@hunkyard/domain";
import { request } from "./client";

const CreatedSessionSchema = SessionSchema.pick({ id: true });

export const fetchHealth = () => request("/health", HealthResponseSchema);

export const fetchSessions = () => request("/sessions", SessionSummarySchema.array());

/** The saved review defaults, planned against the repository's settings. */
export const fetchSavedPlan = () => request("/review-plan", ReviewPlanSchema);

/** Plans edited options without starting anything; the server refuses an invalid or disallowed plan. */
export const planReview = (options: ReviewOptions) => request("/review-plan", ReviewPlanSchema, { method: "POST", body: options });

export const startReview = (scope: CaptureRequest, review: ReviewOptions) =>
	request("/sessions", CreatedSessionSchema, { method: "POST", body: { scope, review } });

/** Freezes the scope to read without reviewers: no model runs and no code leaves the machine. */
export const startReadThrough = (scope: CaptureRequest) =>
	request("/sessions/walkthrough", CreatedSessionSchema, { method: "POST", body: { scope } });

export const fetchGithubRepository = () => request("/github/repository", GithubRepositoryResponseSchema);

export const startPullRequestReview = (pullRequest: PullRequestRequest, review: ReviewOptions) =>
	request("/github/reviews", CreatedSessionSchema, { method: "POST", body: { ...pullRequest, review } });
