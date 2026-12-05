import { z } from "zod";
import { OmissionSchema, safePath } from "./capture";
import { GitObjectIdSchema } from "./snapshot";

export const ContextManifestSchema = z.object({
	id: z.string().uuid(),
	snapshotId: z.string().uuid(),
	policyHash: z.string(),
	promptVersion: z.enum(["correctness-v1", "correctness-v2"]),
	files: z.array(safePath),
	excludedFiles: z.array(safePath),
	redacted: z.literal(true),
	maxInputTokens: z.number().int().positive(),
	createdAt: z.string().datetime(),
	entries: z
		.array(
			z.object({
				path: safePath,
				oid: GitObjectIdSchema,
				reason: z.enum(["surrounding", "import", "symbol", "test", "reference", "semantic"]),
				startLine: z.number().int().positive(),
				endLine: z.number().int().positive(),
				text: z.string(),
				hash: z.string(),
			}),
		)
		.optional(),
	omissions: z.array(OmissionSchema).optional(),
	redactions: z.array(z.object({ path: safePath, count: z.number().int().positive() })).optional(),
	usedBytes: z.number().int().nonnegative().optional(),
	semantic: z
		.object({
			provider: z.enum(["ollama", "compatible"]),
			model: z.string(),
			endpoint: z.string(),
			candidates: z.number().int().nonnegative(),
			version: z.literal(1),
		})
		.strict()
		.optional(),
});
export type ContextManifest = z.infer<typeof ContextManifestSchema>;
