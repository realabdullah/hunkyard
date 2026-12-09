import { z } from "zod";
import { safePath } from "./capture";

export const FindingSchema = z.object({
	file: safePath,
	line: z.number().int().positive(),
	citationCorrection: z
		.object({
			reportedLine: z.number().int().positive(),
			method: z.literal("unique-exact-changed-line"),
		})
		.optional(),
	side: z.enum(["old", "new"]).default("new"),
	severity: z.enum(["critical", "high", "medium", "low", "info", "major", "minor"]),
	confidence: z.enum(["low", "medium", "high"]).optional(),
	confidenceScore: z.number().min(0).max(1).optional(),
	title: z.string().min(1).max(300),
	explanation: z.string().min(1).max(8000),
	evidence: z.string().min(1).max(4000),
	recommendation: z.string().min(1).max(8000),
});
export type FindingDraft = z.infer<typeof FindingSchema>;
export const ReviewOutputSchema = z.object({ findings: z.array(FindingSchema).max(50) });
