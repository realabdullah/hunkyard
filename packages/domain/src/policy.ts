import { z } from "zod";
import { safePath } from "./capture";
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
