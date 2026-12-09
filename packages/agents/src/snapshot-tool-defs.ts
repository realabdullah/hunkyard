import { type SnapshotToolName, SnapshotToolNameSchema, type ToolCallRecord } from "@hunkyard/domain";

export type ToolDefinition = {
	name: SnapshotToolName;
	description: string;
	parameters: Record<string, unknown>;
};

export const snapshotToolDefinitions: readonly ToolDefinition[] = [
	{
		name: "read_file",
		description: "Read a numbered line range from a file in the frozen Git snapshot.",
		parameters: {
			type: "object",
			additionalProperties: false,
			required: ["path"],
			properties: {
				path: { type: "string", description: "Repository-relative file path." },
				start_line: { type: "integer", minimum: 1, description: "1-based start line (default 1)." },
				end_line: { type: "integer", minimum: 1, description: "1-based inclusive end line (max 200 lines per call)." },
			},
		},
	},
	{
		name: "find_definition",
		description: "Find where a symbol (function, class, type, method) is defined in the frozen snapshot.",
		parameters: {
			type: "object",
			additionalProperties: false,
			required: ["symbol"],
			properties: {
				symbol: { type: "string", description: "Exact symbol name to locate." },
			},
		},
	},
	{
		name: "find_references",
		description: "Find call sites and references to a symbol in the frozen snapshot.",
		parameters: {
			type: "object",
			additionalProperties: false,
			required: ["symbol"],
			properties: {
				symbol: { type: "string", description: "Exact symbol name to find references for." },
			},
		},
	},
	{
		name: "search",
		description: "Case-insensitive text search across files in the frozen snapshot.",
		parameters: {
			type: "object",
			additionalProperties: false,
			required: ["text"],
			properties: {
				text: { type: "string", description: "Literal substring to search for." },
				path: { type: "string", description: "Optional directory or file path prefix filter." },
			},
		},
	},
	{
		name: "list_dir",
		description: "List files and subdirectories in the frozen snapshot.",
		parameters: {
			type: "object",
			additionalProperties: false,
			properties: {
				path: { type: "string", description: "Optional repository-relative directory path (omit for repo root)." },
			},
		},
	},
];

export const openAiToolDefinitions = snapshotToolDefinitions.map((tool) => ({
	type: "function" as const,
	function: { name: tool.name, description: tool.description, parameters: tool.parameters },
}));

export const sanitizeToolArgs = (args: Record<string, unknown>): ToolCallRecord["args"] => {
	const clean: ToolCallRecord["args"] = {};
	for (const [key, value] of Object.entries(args)) {
		if (typeof value === "string") clean[key] = value.slice(0, 200);
		else if (typeof value === "number" && Number.isFinite(value)) clean[key] = value;
		else if (typeof value === "boolean") clean[key] = value;
	}
	return clean;
};

export const parseToolName = (name: string): SnapshotToolName | null => {
	const parsed = SnapshotToolNameSchema.safeParse(name);
	return parsed.success ? parsed.data : null;
};
