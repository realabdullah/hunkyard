import { InteractionSchema, PatchEffectsSchema, type ReviewOptions, SessionSchema } from "@hunkyard/domain";
import { request } from "./client";
import { Accepted, latestRevision } from "./endpoints";

/** Every run of a review, newest last; reruns repeat or recapture the frozen snapshot. */
export const fetchRuns = (id: string) => request(`/sessions/${id}/runs`, SessionSchema.array());

export type RerunInput = { recapture: boolean; paths?: string[] | undefined; review?: ReviewOptions | undefined };

/** Reviews the same frozen code again, or captures the scope afresh first (optionally only some paths), with chosen reviewers. */
export const rerunReview = (id: string, revision: number, input: RerunInput) =>
	request(`/sessions/${id}/runs`, Accepted, {
		method: "POST",
		body: {
			revision,
			recapture: input.recapture,
			...(input.paths?.length ? { paths: input.paths } : {}),
			...(input.review ? { review: input.review } : {}),
		},
	});

export const cancelReview = (id: string) => request(`/sessions/${id}/cancel`, Accepted, { method: "POST" });

/** Asks the model for a whole-file fix; the server turns its answer into a patch preview and returns the saved interaction. */
export const draftPatch = async (id: string, fix: { runId: string; file: string; findingId: string }) => {
	const revision = await latestRevision(id);
	return request(`/sessions/${id}/patches/draft`, InteractionSchema, { method: "POST", body: { ...fix, revision } });
};

/** A fix written or trimmed by the reviewer, previewed against the frozen file like a drafted one. */
export const proposePatch = async (id: string, fix: { runId: string; file: string; findingId: string; replacement: string }) => {
	const revision = await latestRevision(id);
	return request(`/sessions/${id}/patches`, InteractionSchema, { method: "POST", body: { ...fix, revision } });
};

/** What applying the patch would touch on disk, in the server's words. */
export const patchEffects = (id: string, patchId: string, isolated: boolean) =>
	request(`/sessions/${id}/patches/${patchId}/effects?isolated=${isolated}`, PatchEffectsSchema);

export const approvePatch = async (id: string, patchId: string, isolated: boolean) => {
	const revision = await latestRevision(id);
	await request(`/sessions/${id}/patches/${patchId}/approve`, Accepted, { method: "POST", body: { revision, approved: true, isolated } });
};

export const applyPatch = async (id: string, patchId: string, approvalToken: string) => {
	const revision = await latestRevision(id);
	await request(`/sessions/${id}/patches/${patchId}/apply`, Accepted, { method: "POST", body: { revision, approvalToken } });
};

export type MessageDraft = { runId: string; text: string; kind: "note" | "question"; findingId?: string; model?: string };

/** Saves a note; questions go through the answer stream instead. */
export const postMessage = async (id: string, message: MessageDraft) => {
	const revision = await latestRevision(id);
	await request(`/sessions/${id}/messages`, Accepted, { method: "POST", body: { ...message, revision } });
};

export const reactToMessage = async (id: string, messageId: string, reaction: "helpful" | "disagree") => {
	const revision = await latestRevision(id);
	await request(`/sessions/${id}/messages/${messageId}/reaction`, Accepted, { method: "POST", body: { revision, reaction } });
};
