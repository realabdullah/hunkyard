import type { ModelTarget, Provider } from "@hunkyard/domain";
import { providerNames } from "../start/destinations";

export const providerBlurbs: Record<Provider, string> = {
	ollama: "Local models running on this machine",
	"lm-studio": "Local server from LM Studio",
	"llama-cpp": "Local llama.cpp server",
	compatible: "Any local OpenAI-compatible server",
	openai: "Hosted API at api.openai.com",
	deepseek: "Hosted API at api.deepseek.com",
	agentrouter: "Hosted gateway to upstream models",
	"claude-code": "Your Claude Code login via Anthropic",
	codex: "Your Codex login via OpenAI",
};

export const cliConsentNotes: Partial<Record<Provider, string>> = {
	"claude-code": " Hunkyard runs your installed Claude Code CLI with its tools off, in a temporary home folder that is deleted afterwards.",
	codex:
		" Hunkyard runs your installed Codex CLI read-only with your Codex login and asks it not to save the session. Codex still keeps its usual logs and caches in ~/.codex.",
};

export const cliLoginHelp: Partial<Record<Provider, string>> = {
	"claude-code": "Claude Code is installed. Save a token below to let Hunkyard use it.",
	codex: "Codex is installed but not logged in. Run `codex login` in a terminal.",
};

export const providerLabel = (provider: Provider) => providerNames[provider];

export type NumericModelField = "temperature" | "topP" | "contextWindow" | "maxTokens" | "maxReviewTokens" | "timeoutMs" | "maxConcurrency";

export const modelTuningFields: readonly {
	key: NumericModelField;
	label: string;
	min: number;
	max: number;
	step: number;
	fallback: number;
}[] = [
	{ key: "temperature", label: "Temperature", min: 0, max: 2, step: 0.1, fallback: 0 },
	{ key: "topP", label: "Top P", min: 0.01, max: 1, step: 0.01, fallback: 1 },
	{ key: "contextWindow", label: "Context window hint", min: 1024, max: 2_000_000, step: 1, fallback: 128_000 },
	{ key: "maxTokens", label: "Output tokens per request", min: 256, max: 16_000, step: 1, fallback: 4000 },
	{ key: "maxReviewTokens", label: "Total review budget", min: 512, max: 4_000_000, step: 1, fallback: 400_000 },
	{ key: "timeoutMs", label: "Timeout (ms)", min: 100, max: 600_000, step: 1, fallback: 120_000 },
	{ key: "maxConcurrency", label: "Concurrent reviews", min: 1, max: 8, step: 1, fallback: 1 },
];

export type ModelDraft = ModelTarget & { allowCloud: boolean };
