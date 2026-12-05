import { z } from "zod";
import { safePath } from "./capture";
import { ModelConfigSchema } from "./model-config";
import { ReviewOptionsSchema } from "./review-plan";

const rules = z.array(z.string().max(4000)).max(100).default([]);
export const UserConfigSchema = z
	.object({
		version: z.literal(1).default(1),
		model: ModelConfigSchema.prefault({}),
		review: ReviewOptionsSchema.optional(),
		rules,
		cloudConsent: z.record(z.string(), z.boolean()).default({}),
		contextCloudConsent: z.record(z.string(), z.boolean()).optional(),
		cloudDestinations: z.record(z.string(), z.array(z.string().url()).max(10)).optional(),
	})
	.strict();
export const ProjectConfigSchema = z
	.object({
		rules,
		exclude: z.array(safePath).max(100).default([]),
		instructionSources: z.array(z.enum(["agents", "claude", "copilot", "cursor", "pr-agent", "hunkyard"])).optional(),
		instructionOrder: z.array(safePath).max(100).default([]),
		contextBytes: z.number().int().min(1024).max(100000).default(24000),
	})
	.strict();
