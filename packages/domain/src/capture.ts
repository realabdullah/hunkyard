import { z } from "zod";

export const safePath = z
	.string()
	.min(1)
	.refine(
		(path) => !path.startsWith("/") && !path.includes("\\") && !path.split("/").includes("..") && !path.includes("\0"),
		"Invalid repository-relative path",
	);
export const ReviewScopeSchema = z.enum(["staged", "unstaged", "working-tree", "branch", "commit-range"]);
export const CaptureRequestSchema = z
	.object({
		kind: ReviewScopeSchema.default("staged"),
		includeUntracked: z.boolean().default(false),
		paths: z.array(safePath).max(200).default([]),
		baseRef: z.string().min(1).max(500).optional(),
		from: z.string().min(1).max(500).optional(),
		to: z.string().min(1).max(500).optional(),
		renameThreshold: z.number().int().min(1).max(100).default(50),
	})
	.strict()
	.superRefine((value, ctx) => {
		if (value.kind === "branch" && !value.baseRef) ctx.addIssue({ code: "custom", message: "Branch scope requires baseRef" });
		if (value.kind === "commit-range" && (!value.from || !value.to)) ctx.addIssue({ code: "custom", message: "Commit range requires from and to" });
		if (value.includeUntracked && !["unstaged", "working-tree"].includes(value.kind)) {
			ctx.addIssue({ code: "custom", message: "Untracked inclusion requires a local working scope" });
		}
	});
export type CaptureRequest = z.infer<typeof CaptureRequestSchema>;
export const OmissionSchema = z.object({ path: safePath, reason: z.string().min(1) });
