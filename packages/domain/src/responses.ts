import { z } from "zod";
import { ModelTargetSchema } from "./model-config";
import { ApprovedLearnedRuleSchema, LearnedRuleSuggestionSchema, PolicySchema } from "./policy";

/** `GET /health`: the repository's model target and its folder name, for display only. */
export const HealthResponseSchema = z.object({ ok: z.literal(true), target: ModelTargetSchema, name: z.string().nullable() });
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

/** `GET /github/repository`: the `owner/name` a PR number resolves against. */
export const GithubRepositoryResponseSchema = z.object({ repository: z.string().min(1) });

/** `GET /storage`: local SQLite history counts and size on disk. */
export const StorageUsageSchema = z.object({
	sessions: z.number().int().nonnegative(),
	runs: z.number().int().nonnegative(),
	snapshots: z.number().int().nonnegative(),
	bytes: z.number().int().nonnegative(),
});
export type StorageUsage = z.infer<typeof StorageUsageSchema>;

/** `POST /models/probe` and `POST /models/capabilities`. */
export const ProbeResultSchema = z.object({
	ready: z.boolean(),
	models: z.array(z.string()).optional(),
	structuredOutput: z.enum(["verified", "failed", "unavailable"]).optional(),
	toolUse: z.enum(["verified", "failed", "untested"]).optional(),
	limitation: z.string().optional(),
});
export type ProbeResult = z.infer<typeof ProbeResultSchema>;

/** `POST /models/list`. */
export const ModelListResponseSchema = z.object({ models: z.array(z.string()) });

/** `GET /policy`: active repository rule bundle and user-level rules. */
export const PolicyResponseSchema = z.object({
	policy: PolicySchema,
	userRules: z.array(z.string()),
});
export type PolicyResponse = z.infer<typeof PolicyResponseSchema>;

/** `GET /learned-rules` and `POST /learned-rules`: pending suggestions and approved `.hunkyard/review.md` rules. */
export const LearnedRulesResponseSchema = z.object({
	suggestions: z.array(LearnedRuleSuggestionSchema),
	approved: z.array(ApprovedLearnedRuleSchema),
	sourceDisabled: z.boolean().optional(),
});
export type LearnedRulesResponse = z.infer<typeof LearnedRulesResponseSchema>;

/** `POST /retention`. */
export const RetentionResponseSchema = z.object({ deleted: z.number().int().nonnegative() });
