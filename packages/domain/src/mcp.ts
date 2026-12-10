import { z } from "zod";
import { safePath } from "./capture";
import { FindingSchema } from "./finding";
import { HandoffStatusFilterSchema } from "./handoff";
import { FindingStatusSchema } from "./interaction";

const sessionRef = z.union([z.string().uuid(), z.literal("latest")]);

const safeFileFilter = z
	.string()
	.min(1)
	.transform((value) => (value.endsWith("/") && value.length > 1 ? value.slice(0, -1) : value))
	.pipe(safePath);

export const McpJsonRpcIdSchema = z.object({
	id: z.union([z.string(), z.number(), z.null()]).optional(),
});

export const McpJsonRpcRequestSchema = z.object({
	jsonrpc: z.literal("2.0"),
	id: z.union([z.string(), z.number(), z.null()]).optional(),
	method: z.string().min(1),
	params: z.record(z.string(), z.unknown()).optional(),
});

export const McpToolCallParamsSchema = z.object({
	name: z.string().min(1),
	arguments: z.record(z.string(), z.unknown()).default({}),
});

export const McpListSessionsArgsSchema = z
	.object({
		limit: z.number().int().min(1).max(100).default(20),
	})
	.strict();

export const McpGetHandoffArgsSchema = z
	.object({
		sessionId: sessionRef.default("latest"),
		status: HandoffStatusFilterSchema.optional(),
	})
	.strict();

export const McpListFindingsArgsSchema = z
	.object({
		sessionId: sessionRef.default("latest"),
		status: z.union([FindingStatusSchema, z.literal("all")]).default("accepted"),
		severity: FindingSchema.shape.severity.optional(),
		file: safeFileFilter.optional(),
	})
	.strict();

export const McpGetFindingDetailArgsSchema = z
	.object({
		sessionId: sessionRef.default("latest"),
		findingId: z.string().uuid(),
	})
	.strict();
