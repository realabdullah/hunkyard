import type { AgentId, ContextManifest, FindingDraft, ModelTarget, PluginManifest, ReviewSnapshot } from "@hunkyard/domain";

export type ReviewProgress = { stage: "request" | "response" | "repair"; attempt: number };

export type ReviewInput = {
	plugin?: PluginManifest | undefined;
	agentId?: AgentId;
	candidates?: FindingDraft[] | undefined;
	reserve?: (input: number, output: number) => void;
	onUsage?: (input: number | undefined, output: number | undefined) => void;
	snapshot: ReviewSnapshot;
	instructions: string[];
	target: ModelTarget;
	exclusions: string[];
	context?: ContextManifest | undefined;
	signal: AbortSignal;
	onProgress?: (progress: ReviewProgress) => Promise<void> | void;
};

export type ReviewAgent = { review(input: ReviewInput): Promise<FindingDraft[]> };
