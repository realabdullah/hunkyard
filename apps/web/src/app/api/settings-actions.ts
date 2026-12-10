import {
	type ConfigUpdateRequest,
	type LearnedRuleAction,
	LearnedRulesResponseSchema,
	ModelListResponseSchema,
	ModelTargetSchema,
	PolicyResponseSchema,
	ProbeResultSchema,
	type Provider,
	PublicationSchema,
	RetentionResponseSchema,
	type ReviewOptions,
	StorageUsageSchema,
} from "@hunkyard/domain";
import { request } from "./client";
import { Accepted, latestRevision } from "./endpoints";

const RawJson = { parse: (data: unknown) => data };

export const saveConfig = (update: ConfigUpdateRequest) => request("/config", ModelTargetSchema, { method: "POST", body: update });

export const saveSecret = (provider: Provider, secret: string | null) =>
	request("/config/secret", Accepted, { method: "POST", body: { provider, secret } });

export const listProviderModels = async (provider: Provider, endpoint: string) =>
	(await request("/models/list", ModelListResponseSchema, { method: "POST", body: { provider, endpoint } })).models;

export const probeModel = () => request("/models/probe", ProbeResultSchema, { method: "POST" });

export const probeModelCapabilities = () => request("/models/capabilities", ProbeResultSchema, { method: "POST" });

export const fetchPolicy = () => request("/policy", PolicyResponseSchema);

export const fetchLearnedRules = () => request("/learned-rules", LearnedRulesResponseSchema);

export const decideLearnedRule = (action: LearnedRuleAction) =>
	request("/learned-rules", LearnedRulesResponseSchema, { method: "POST", body: action });

export const fetchStorageUsage = () => request("/storage", StorageUsageSchema);

export const pruneHistory = (before: string, keepLatest: number) =>
	request("/retention", RetentionResponseSchema, { method: "POST", body: { before, keepLatest } });

export const exportSession = (id: string, includeSource: boolean) =>
	request(`/sessions/${id}/export`, RawJson, { method: "POST", body: { includeSource } });

export const deleteSession = (id: string, revision: number) => request(`/sessions/${id}`, Accepted, { method: "DELETE", body: { revision } });

export const refreshPullRequest = (id: string, revision: number, review?: ReviewOptions) =>
	request(`/sessions/${id}/github/refresh`, Accepted, {
		method: "POST",
		body: { revision, allowGitHub: true, ...(review ? { review } : {}) },
	});

export const previewPublication = async (id: string, runId: string | undefined, findingIds: string[]) => {
	const revision = await latestRevision(id);
	return request(`/sessions/${id}/github/previews`, PublicationSchema, {
		method: "POST",
		body: { revision, ...(runId ? { runId } : {}), findingIds },
	});
};

export const publishPublication = async (id: string, publicationId: string) => {
	const revision = await latestRevision(id);
	return request(`/sessions/${id}/github/publications/${publicationId}`, PublicationSchema, {
		method: "POST",
		body: { revision, confirm: true, allowGitHub: true },
	});
};
