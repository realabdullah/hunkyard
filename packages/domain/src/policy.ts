import { z } from "zod";
import { safePath } from "./capture";
import { DismissReasonSchema } from "./interaction";
import { PluginManifestSchema } from "./plugin";

export const PolicySchema = z.object({
	plugin: PluginManifestSchema.optional(),
	version: z.literal(1),
	hash: z.string(),
	instructions: z.array(z.string()),
	sources: z.array(
		z.object({
			path: z.string(),
			hash: z.string(),
			truncated: z.boolean(),
			format: z.string().optional(),
			patterns: z.array(z.string()).optional(),
			content: z.string().optional(),
		}),
	),
	exclusions: z.array(z.string()),
	fileRules: z.array(z.object({ path: safePath, sourcePaths: z.array(z.string()) })).optional(),
	conflicts: z.array(z.object({ path: safePath, sources: z.array(z.string()), resolution: z.string() })).optional(),
	diagnostics: z.array(z.string()).optional(),
});
export type ReviewPolicyBundle = z.infer<typeof PolicySchema>;

export const LearnedRuleSuggestionSchema = z.object({
	id: z.string().min(1).max(128),
	text: z.string().min(1).max(1000),
	reason: DismissReasonSchema,
	count: z.number().int().positive(),
	scope: z.string().min(1).max(400),
	files: z.array(safePath).max(20),
	lastDismissedAt: z.string().datetime(),
});
export type LearnedRuleSuggestion = z.infer<typeof LearnedRuleSuggestionSchema>;

export const ApprovedLearnedRuleSchema = z.object({
	id: z.string().min(1).max(128),
	text: z.string().min(1).max(1000),
});
export type ApprovedLearnedRule = z.infer<typeof ApprovedLearnedRuleSchema>;

export const DismissedLearnedStateSchema = z.object({
	dismissed: z.record(z.string(), z.number().int().positive()).default({}),
});

/** deterministic content id shared between suggested rules and approved rules in `.hunkyard/review.md`. */
export const learnedRuleId = (text: string): string => {
	const normalized = text.replace(/\s+/g, " ").trim().toLowerCase();
	let high = 0x811c9dc5;
	let low = 0x811c9dc5;
	for (let index = 0; index < normalized.length; index += 1) {
		const code = normalized.charCodeAt(index);
		high = Math.imul(high ^ code, 0x01000193) >>> 0;
		low = Math.imul(low ^ (code + index), 0x01000193) >>> 0;
	}
	return `${high.toString(16).padStart(8, "0")}${low.toString(16).padStart(8, "0")}`;
};
