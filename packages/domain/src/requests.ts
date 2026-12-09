import { z } from "zod";
import { CaptureRequestSchema, safePath } from "./capture";
import { ModelConfigSchema } from "./model-config";
import { ProviderSchema } from "./providers";
import { ReviewOptionsSchema } from "./review-plan";

export const StartReviewSchema = z.object({ scope: CaptureRequestSchema, review: ReviewOptionsSchema.optional() }).strict();
export const RunRequestSchema = z
	.object({
		revision: z.number().int().nonnegative(),
		recapture: z.boolean().default(false),
		review: ReviewOptionsSchema.optional(),
		paths: z.array(safePath).max(200).optional(),
	})
	.strict()
	.refine((value) => !value.paths?.length || value.recapture, "Targeted rerun requires recapture");
export const RevisionRequestSchema = z.object({ revision: z.number().int().nonnegative() }).strict();
export const ExportRequestSchema = z.object({ includeSource: z.boolean().default(false) }).strict();
export const RetentionRequestSchema = z.object({ before: z.string().datetime(), keepLatest: z.number().int().min(0).max(100000) }).strict();
export const SecretRequestSchema = z.object({ provider: ProviderSchema, secret: z.string().min(1).max(4096).nullable() }).strict();
export const ModelListRequestSchema = z.object({ provider: ProviderSchema, endpoint: z.string().url().max(200) }).strict();
export const ConfigUpdateRequestSchema = z
	.object({
		model: ModelConfigSchema.optional(),
		allowCloud: z.boolean().optional(),
		review: ReviewOptionsSchema.optional(),
		rules: z.array(z.string().max(4000)).max(100).optional(),
	})
	.strict()
	.refine((value) => value.model !== undefined || value.review !== undefined || value.rules !== undefined, "Expected configuration update");
export type ConfigUpdateRequest = z.infer<typeof ConfigUpdateRequestSchema>;
