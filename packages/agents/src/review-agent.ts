import type {
	AgentId,
	ContextManifest,
	DiagnosticsBundle,
	DismissReason,
	FindingDraft,
	ModelTarget,
	PluginManifest,
	ReviewSnapshot,
	SnapshotToolExecutor,
	ToolCallRecord,
} from "@hunkyard/domain";

export type ReviewProgress = { stage: "request" | "tool" | "response" | "repair"; attempt: number };

export type ReviewInput = {
	plugin?: PluginManifest | undefined;
	agentId?: AgentId;
	candidates?: FindingDraft[] | undefined;
	tools?: SnapshotToolExecutor | undefined;
	maxToolCalls?: number | undefined;
	onToolCall?: ((record: ToolCallRecord) => void) | undefined;
	reserve?: (input: number, output: number) => void;
	onUsage?: (input: number | undefined, output: number | undefined) => void;
	snapshot: ReviewSnapshot;
	instructions: string[];
	target: ModelTarget;
	exclusions: string[];
	context?: ContextManifest | undefined;
	diagnostics?: DiagnosticsBundle | undefined;
	incremental?: { includeFiles: string[]; hunksByFile?: Record<string, number[]> | undefined } | undefined;
	pastDismissals?: { file: string; line: number; side: "old" | "new"; title: string; evidence: string; reason: DismissReason }[] | undefined;
	signal: AbortSignal;
	onProgress?: (progress: ReviewProgress) => Promise<void> | void;
};

export type ReviewAgent = { review(input: ReviewInput): Promise<FindingDraft[]> };
