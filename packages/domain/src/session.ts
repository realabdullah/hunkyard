import { z } from "zod";
import { ContextManifestSchema } from "./context-manifest";
import { FindingSchema } from "./finding";
import { ModelTargetSchema } from "./model-config";
import { PolicySchema } from "./policy";
import { ProviderSchema } from "./providers";
import { AgentIdSchema, ReviewPlanSchema } from "./review-plan";
import { type ReviewSnapshot, SnapshotSchema } from "./snapshot";

const RunStatusSchema = z.enum(["queued", "running", "completed", "failed", "cancelled"]);

export const OrchestrationSchema = z.object({
	reservedTokens: z.number().int().nonnegative(),
	estimatedCostUsd: z.number().finite().nonnegative(),
	reportedInputTokens: z.number().int().nonnegative(),
	reportedOutputTokens: z.number().int().nonnegative(),
	usageComplete: z.boolean(),
	costComplete: z.boolean(),
	agents: z.array(
		z.object({
			id: AgentIdSchema,
			status: RunStatusSchema,
			attempts: z.number().int().nonnegative(),
			findings: z.array(FindingSchema),
			error: z.string().optional(),
		}),
	),
});
export type Orchestration = z.infer<typeof OrchestrationSchema>;

export const DomainEventSchema = z.object({
	version: z.literal(1),
	id: z.string().uuid(),
	sessionId: z.string().uuid(),
	runId: z.string().uuid().optional(),
	cursor: z.number().int().positive(),
	type: z.enum([
		"session.created",
		"snapshot.captured",
		"context.resolved",
		"run.queued",
		"run.started",
		"agent.started",
		"agent.progress",
		"finding.validated",
		"finding.dismissed",
		"run.completed",
		"run.failed",
		"run.cancelled",
	]),
	createdAt: z.string().datetime(),
	data: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
});
export type DomainEvent = z.infer<typeof DomainEventSchema>;

export const SessionSchema = z.object({
	version: z.literal(2),
	id: z.string().uuid(),
	revision: z.number().int().nonnegative(),
	runId: z.string().uuid().optional(),
	state: z.enum(["ready", "reviewing", "interactive", "archived"]).optional(),
	walkthroughOnly: z.literal(true).optional(),
	startedAt: z.string().datetime().optional(),
	context: ContextManifestSchema.optional(),
	status: RunStatusSchema,
	snapshot: SnapshotSchema,
	policy: PolicySchema,
	target: ModelTargetSchema,
	plan: ReviewPlanSchema.optional(),
	orchestration: OrchestrationSchema.optional(),
	findings: z.array(
		FindingSchema.extend({
			id: z.string().uuid(),
			status: z.enum(["open", "dismissed"]),
			snapshotId: z.string().uuid(),
			runId: z.string().uuid().optional(),
			contextManifestId: z.string().uuid().optional(),
			ruleRefs: z.array(z.string()).optional(),
			model: z.string(),
			provider: ProviderSchema,
			policyHash: z.string(),
			promptVersion: z.enum(["correctness-v1", "specialists-v1", "correctness-v2", "specialists-v2"]),
			attributions: z
				.array(
					z.object({
						agent: AgentIdSchema,
						target: ModelTargetSchema,
						promptVersion: z.enum(["specialists-v1", "specialists-v2"]),
					}),
				)
				.min(1)
				.max(6)
				.optional(),
			verified: z.boolean().optional(),
		}),
	),
	instructions: z.array(z.string()),
	createdAt: z.string().datetime(),
	completedAt: z.string().datetime().optional(),
	error: z.string().optional(),
});
export type ReviewSession = z.infer<typeof SessionSchema>;
export type Finding = ReviewSession["findings"][number];

export type SessionSummary = Pick<ReviewSession, "id" | "revision" | "status" | "target" | "createdAt"> & {
	snapshot: Pick<ReviewSnapshot, "files"> &
		Partial<Pick<ReviewSnapshot, "scope">> & {
			pullRequest?: { number: number; title: string };
		};
	findingCount?: number;
};
