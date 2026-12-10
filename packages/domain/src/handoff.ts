import { z } from "zod";
import { ReviewScopeSchema, safePath } from "./capture";
import { FindingSchema } from "./finding";
import { FindingStatusSchema } from "./interaction";

export const HandoffStatusFilterSchema = z.enum(["accepted", "open", "all"]);
export type HandoffStatusFilter = z.infer<typeof HandoffStatusFilterSchema>;

export const HandoffVerdictSchema = z.enum(["approve", "request-changes", "pending"]);
export type HandoffVerdict = z.infer<typeof HandoffVerdictSchema>;

export const HandoffPayloadSchema = z.object({
	version: z.literal(1),
	sessionId: z.string().uuid(),
	runId: z.string().uuid(),
	snapshotId: z.string().uuid(),
	scope: ReviewScopeSchema,
	statusFilter: HandoffStatusFilterSchema,
	verdict: HandoffVerdictSchema,
	summary: z.string(),
	counts: z.object({
		files: z.number().int().nonnegative(),
		findings: z.number().int().nonnegative(),
		notes: z.number().int().nonnegative(),
		accepted: z.number().int().nonnegative(),
		open: z.number().int().nonnegative(),
		fixed: z.number().int().nonnegative(),
		dismissed: z.number().int().nonnegative(),
	}),
	findings: z.array(
		z.object({
			id: z.string().uuid(),
			file: safePath,
			line: z.number().int().positive(),
			side: z.enum(["old", "new"]),
			severity: FindingSchema.shape.severity,
			status: FindingStatusSchema,
			title: z.string().min(1),
			explanation: z.string().min(1),
			evidence: z.string().min(1),
			recommendation: z.string().min(1),
			snippet: z.string().nullable(),
		}),
	),
	notes: z.array(
		z.object({
			id: z.string().uuid(),
			file: safePath,
			line: z.number().int().positive().nullable(),
			side: z.enum(["old", "new"]),
			text: z.string().min(1),
			snippet: z.string().nullable(),
			createdAt: z.string().datetime(),
		}),
	),
	prompt: z.string().min(1),
});
export type HandoffPayload = z.infer<typeof HandoffPayloadSchema>;
