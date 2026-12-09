import { z } from "zod";
import { safePath } from "./capture";
import { ReviewOptionsObjectSchema } from "./review-plan";

export const ShareablePolicySchema = z
	.object({
		version: z.literal(1),
		name: z.string().trim().min(1).max(100),
		rules: z.array(z.string().trim().min(1).max(4000)).max(20),
		exclude: z.array(safePath).max(100),
		review: ReviewOptionsObjectSchema.omit({ agentModels: true, prices: true }),
	})
	.strict();
export type ShareablePolicy = z.infer<typeof ShareablePolicySchema>;

const count = z.number().int().nonnegative();
const ratio = z.number().finite().min(0).max(1);
export const BenchmarkReportSchema = z
	.object({
		synthetic: z.boolean(),
		rows: z
			.array(
				z
					.object({
						model: z.string().min(1).max(200),
						profile: z.enum(["quick", "standard", "deep"]),
						verify: z.boolean(),
						status: z.string(),
						truePositives: count,
						falsePositives: count,
						recall: ratio,
						precision: ratio,
						rawCandidates: count,
						finalFindings: count,
						reservedTokens: count,
						elapsedMs: z.number().finite().nonnegative().optional(),
						error: z.string().optional(),
					})
					.strict(),
			)
			.min(1)
			.max(1000),
	})
	.strict();
export type BenchmarkReport = z.infer<typeof BenchmarkReportSchema>;
