import { type AgentId, isAgentCliProvider, isHostedProvider, type ModelTarget, type Provider } from "@hunkyard/domain";

export const providerNames: Record<Provider, string> = {
	ollama: "Ollama",
	"lm-studio": "LM Studio",
	"llama-cpp": "llama.cpp",
	compatible: "Compatible API",
	openai: "OpenAI",
	deepseek: "DeepSeek",
	agentrouter: "AgentRouter",
	"claude-code": "Claude Code",
	codex: "Codex",
};

/** How code reaches a destination: stays here, leaves over HTTPS, leaves through a CLI login, or is refused for lack of consent. */
export type Reach = "local" | "leaves" | "cli" | "needs-consent";

export type Destination = {
	key: string;
	provider: string;
	model: string;
	host: string;
	reach: Reach;
	reviewers: AgentId[];
};

const hostOf = (endpoint: string) => {
	try {
		return new URL(endpoint).host;
	} catch {
		return endpoint;
	}
};

export const reachOf = (target: ModelTarget): Reach => {
	if (!isHostedProvider(target.provider)) return "local";
	if (target.privacy !== "cloud-allowed" || !target.cloudConsent) return "needs-consent";
	return isAgentCliProvider(target.provider) ? "cli" : "leaves";
};

/** Groups reviewers by the exact place their code goes, so every destination is named once. A route without a reviewer names only the place. */
export const destinationsOf = (routes: readonly { id?: AgentId; target: ModelTarget }[]): Destination[] => {
	const byKey = new Map<string, Destination>();
	for (const { id, target } of routes) {
		const reach = reachOf(target);
		// Reach is part of the key so a refused route is never merged into one that is allowed.
		const key = `${target.provider}|${target.endpoint}|${target.model}|${reach}`;
		const found = byKey.get(key);
		const reviewers = id ? [id] : [];
		if (found) found.reviewers.push(...reviewers);
		else
			byKey.set(key, {
				key,
				provider: providerNames[target.provider],
				model: target.model,
				host: hostOf(target.endpoint),
				reach,
				reviewers,
			});
	}
	return [...byKey.values()];
};

/** The one privacy state the shell shows: refused beats leaving, leaving beats local. */
export const privacyOf = (destinations: readonly Destination[]): "local" | "leaves" | "needs-consent" => {
	if (destinations.some((destination) => destination.reach === "needs-consent")) return "needs-consent";
	if (destinations.some((destination) => destination.reach !== "local")) return "leaves";
	return "local";
};
