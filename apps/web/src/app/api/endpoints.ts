import {
	type CaptureRequest,
	type DismissReason,
	type FindingStatus,
	GithubRepositoryResponseSchema,
	HealthResponseSchema,
	InteractionSchema,
	type PullRequestRequest,
	type ReviewOptions,
	ReviewPlanSchema,
	SessionSchema,
	SessionSummarySchema,
	type WalkthroughRequest,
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

export const fetchSession = (id: string) => request(`/sessions/${id}`, SessionSchema);

export const fetchInteraction = (id: string) => request(`/sessions/${id}/interaction`, InteractionSchema);

export const Accepted = { parse: () => undefined };

/** The interaction's current revision: every change is sent against it, so a stale tab can't overwrite a newer one. */
export const latestRevision = async (id: string) => (await fetchInteraction(id)).revision;

export const setFindingStatus = async (id: string, findingId: string, decision: { runId: string; status: FindingStatus; reason?: DismissReason }) => {
	const revision = await latestRevision(id);
	await request(`/sessions/${id}/findings/${findingId}/status`, Accepted, { method: "POST", body: { ...decision, revision } });
};

type ReadThroughChange = WalkthroughRequest extends infer Request ? (Request extends unknown ? Omit<Request, "revision"> : never) : never;

/** Marks a file read, adds or removes a note, or records the verdict, in the reviewer's own pass over the snapshot. */
export const updateReadThrough = async (id: string, change: ReadThroughChange) => {
	const revision = await latestRevision(id);
	await request(`/sessions/${id}/walkthrough`, Accepted, { method: "POST", body: { ...change, revision } });
};
