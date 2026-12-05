import { z } from "zod";
import { CaptureRequestSchema, OmissionSchema, ReviewScopeSchema, safePath } from "./capture";
import { PullRequestContextSchema } from "./pull-request";

export const GitObjectIdSchema = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);
const fileMode = z
	.string()
	.regex(/^\d{6}$/)
	.nullable();
export const SnapshotFileChangeSchema = z.object({
	status: z.enum(["A", "D", "M", "R", "T"]),
	oldPath: safePath.nullable(),
	newPath: safePath.nullable(),
	oldMode: fileMode,
	newMode: fileMode,
	oldOid: GitObjectIdSchema.nullable(),
	newOid: GitObjectIdSchema.nullable(),
	binary: z.boolean(),
});
export type SnapshotFileChange = z.infer<typeof SnapshotFileChangeSchema>;
export const SnapshotSchema = z.object({
	version: z.literal(2),
	id: z.string().uuid(),
	scope: ReviewScopeSchema,
	capture: CaptureRequestSchema.optional(),
	pullRequest: PullRequestContextSchema.optional(),
	omissions: z.array(OmissionSchema).optional(),
	diagnostics: z.array(z.string()).optional(),
	repoRoot: z.string().min(1),
	repositoryGitDir: z.string().min(1),
	headSha: GitObjectIdSchema.nullable(),
	baseTree: GitObjectIdSchema,
	indexTree: GitObjectIdSchema,
	sourceIndexTree: GitObjectIdSchema.optional(),
	baseSha: GitObjectIdSchema.optional(),
	comparisonSha: GitObjectIdSchema.optional(),
	diff: z.string().max(350_000),
	diffHash: z.string().regex(/^[a-f0-9]{64}$/),
	gitVersion: z.string(),
	files: z.array(safePath),
	changes: z.array(SnapshotFileChangeSchema),
	sources: z.array(z.object({ oid: GitObjectIdSchema, bytes: z.string(), text: z.string().nullable() })),
	createdAt: z.string().datetime(),
});
export type ReviewSnapshot = z.infer<typeof SnapshotSchema>;
