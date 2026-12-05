import {
	isAgentCliProvider,
	type ModelTarget,
	ModelTargetSchema,
	OllamaChatSchema,
	OllamaModelsSchema,
	OpenAIChatSchema,
	OpenAIModelsSchema,
} from "@hunkyard/domain";
import { listAgentCliModels } from "./agent-cli";
import { chatBody } from "./requests";
import { createModelGateway, type ModelTransport, type SecretResolver, validateTarget } from "./transport";

export type ModelCapabilities = {
	ready: boolean;
	models: string[];
	structuredOutput: "verified" | "failed" | "unavailable";
	toolUse: "untested";
	contextWindow: number | null;
	contextWindowSource: "user-hint" | "unknown";
	checkedAt: string;
	limitation: string;
};

type ProbeOptions = { signal?: AbortSignal; transport?: ModelTransport | undefined; resolveSecret?: SecretResolver | undefined };

const cache = new Map<string, { expires: number; result: ModelCapabilities }>();

/** Asks for one fixed JSON object; the probe contains no repository source. */
const probeStructuredOutput = async (target: ModelTarget, signal: AbortSignal, { transport, resolveSecret }: ProbeOptions) => {
	const schema = {
		type: "object",
		properties: { hunkyard_probe: { type: "string", enum: ["ok"] } },
		required: ["hunkyard_probe"],
		additionalProperties: false,
	};
	const response = await createModelGateway({ transport, resolveSecret }).request(
		target,
		target.provider === "ollama" ? "/api/chat" : "/v1/chat/completions",
		chatBody(
			target,
			[{ role: "user", content: 'Return exactly the JSON object {"hunkyard_probe":"ok"}.' }],
			64,
			target.provider === "deepseek" ? undefined : schema,
		),
		AbortSignal.any([signal, AbortSignal.timeout(Math.min(target.timeoutMs, 30_000))]),
	);
	const raw =
		target.provider === "ollama" ? OllamaChatSchema.parse(response).message.content : OpenAIChatSchema.parse(response).choices[0]?.message.content;
	if (typeof raw !== "string") throw new Error("Missing JSON output.");
	return JSON.stringify(JSON.parse(raw)) === '{"hunkyard_probe":"ok"}' ? "verified" : "failed";
};

export const probeModel = async (target: ModelTarget, { signal = new AbortController().signal, transport, resolveSecret }: ProbeOptions = {}) => {
	const response = await createModelGateway({ transport, resolveSecret }).request(
		target,
		target.provider === "ollama" ? "/api/tags" : "/v1/models",
		undefined,
		AbortSignal.any([signal, AbortSignal.timeout(Math.min(target.timeoutMs, 5000))]),
	);
	const names =
		target.provider === "ollama"
			? OllamaModelsSchema.parse(response).models.map((model) => model.name)
			: OpenAIModelsSchema.parse(response).data.map((model) => model.id);
	return { ready: names.includes(target.model), models: names };
};

/** Explicit opt-in inference probe; it never routes to another model. Results without a test transport are cached for a minute. */
export const probeModelCapabilities = async (target: ModelTarget, options: ProbeOptions = {}): Promise<ModelCapabilities> => {
	const { signal = new AbortController().signal, transport } = options;
	validateTarget(target);
	const key = JSON.stringify(target);
	const cached = cache.get(key);
	if (!transport && cached && cached.expires > Date.now()) return cached.result;
	const endpoint = await probeModel(target, { ...options, signal });
	const result: ModelCapabilities = {
		...endpoint,
		structuredOutput: "unavailable",
		toolUse: "untested",
		contextWindow: target.contextWindow ?? null,
		contextWindowSource: target.contextWindow ? "user-hint" : "unknown",
		checkedAt: new Date().toISOString(),
		limitation: "Tools are untested; reviews use no tools. A context-window hint is not runtime verification.",
	};
	if (endpoint.ready) {
		try {
			result.structuredOutput = await probeStructuredOutput(target, signal, options);
		} catch (error) {
			if (signal.aborted) throw error;
			result.structuredOutput = "failed";
			result.limitation += " Schema probe failed; select JSON or tool-less text mode and validate a smoke review.";
		}
	}
	if (transport) return result;
	if (cache.size >= 100) cache.clear();
	cache.set(key, { expires: Date.now() + 60_000, result });
	return result;
};

const hasConsent = (target: ModelTarget) => {
	try {
		validateTarget(target);
		return true;
	} catch {
		return false;
	}
};

/**
 * Lists the models a provider offers, for the settings picker. Every listing passes the same destination checks as
 * inference, so a hosted catalogue and its key are only requested once the repository has consent. Coding-agent CLIs
 * list locally until then.
 */
export const listModels = async (
	base: ModelTarget,
	provider: ModelTarget["provider"],
	endpoint: string,
	transport?: ModelTransport,
	resolveSecret?: SecretResolver,
) => {
	const target = ModelTargetSchema.parse({ ...base, provider, endpoint, model: "list" });
	if (isAgentCliProvider(provider)) return listAgentCliModels(target, hasConsent(target));
	const { models } = await probeModel(target, { transport, resolveSecret });
	return [...new Set(models)].sort((a, b) => a.localeCompare(b));
};
