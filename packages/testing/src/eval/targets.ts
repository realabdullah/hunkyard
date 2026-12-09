import { isAgentCliProvider, isHostedProvider, type ModelTarget, ModelTargetSchema, type Provider, providerDefaults } from "@hunkyard/domain";
import type { EvalCase } from "./manifest";

const loopbackHosts = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** builds the reviewer target for public eval fixtures; per-token hosted APIs require explicit allowPaid opt-in. */
export const evalTarget = (input: {
	provider: Provider;
	model?: string | undefined;
	endpoint?: string | undefined;
	allowPaid?: boolean | undefined;
}) => {
	const endpoint = input.endpoint ?? providerDefaults[input.provider].endpoint;
	const model = input.model ?? providerDefaults[input.provider].model;
	if (!model) throw new Error(`${input.provider} needs --model.`);
	const hosted = isHostedProvider(input.provider);
	if (hosted && !isAgentCliProvider(input.provider) && !input.allowPaid) {
		throw new Error(`${input.provider} bills per token; pass --allow-paid to authorize a paid eval run, or use a local model / CLI provider.`);
	}
	if (!hosted && !loopbackHosts.has(new URL(endpoint).hostname)) throw new Error("Local eval models must use a loopback endpoint.");
	return (item: EvalCase): ModelTarget =>
		ModelTargetSchema.parse({
			provider: input.provider,
			endpoint,
			model,
			privacy: hosted ? "cloud-allowed" : "local-only",
			cloudConsent: hosted,
			approvedHostedOrigins: hosted ? [new URL(endpoint).origin] : [],
			...(input.provider === "deepseek" ? { structuredOutput: "json" } : {}),
			repository: `eval:${item.repo}`,
			timeoutMs: 600_000,
			maxReviewTokens: 400_000,
		});
};
