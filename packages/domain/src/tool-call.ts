import { z } from "zod";

export const SnapshotToolNameSchema = z.enum(["read_file", "find_definition", "find_references", "search", "list_dir"]);
export type SnapshotToolName = z.infer<typeof SnapshotToolNameSchema>;

export const ToolCallRecordSchema = z.object({
	tool: SnapshotToolNameSchema,
	args: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
	resultBytes: z.number().int().nonnegative(),
	durationMs: z.number().int().nonnegative(),
	ok: z.boolean(),
});
export type ToolCallRecord = z.infer<typeof ToolCallRecordSchema>;

export type SnapshotToolExecutor = {
	call(name: SnapshotToolName, args: Record<string, unknown>): Promise<string>;
};
