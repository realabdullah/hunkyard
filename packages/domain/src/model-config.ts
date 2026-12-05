import { z } from "zod";
import { ProviderSchema } from "./providers";

export const ModelConfigSchema = z.object({
	provider: ProviderSchema.default("ollama"),
	endpoint: z.string().url().default("http://127.0.0.1:11434"),
	model: z.string().min(1).max(200).default("qwen2.5-coder:7b"),
	privacy: z.enum(["local-only", "cloud-allowed"]).default("local-only"),
	timeoutMs: z.number().int().min(100).max(600_000).default(120_000),
	maxTokens: z.number().int().min(256).max(16000).default(4000),
	temperature: z.number().min(0).max(2).optional(),
	topP: z.number().gt(0).max(1).optional(),
	contextWindow: z.number().int().min(1024).max(2_000_000).optional(),
	maxReviewTokens: z.number().int().min(512).max(4_000_000).optional(),
	maxConcurrency: z.number().int().min(1).max(8).optional(),
	structuredOutput: z.enum(["json", "schema", "text"]).optional(),
});
export type ModelConfig = z.infer<typeof ModelConfigSchema>;
export const ModelTargetSchema = ModelConfigSchema.extend({
	cloudConsent: z.boolean(),
	approvedHostedOrigins: z.array(z.string().url()).max(10).optional(),
	repository: z.string(),
});
export type ModelTarget = z.infer<typeof ModelTargetSchema>;
