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
import { chatBody, toolChatBody } from "./requests";
import { responseToolCalls } from "./review-output";
import { openAiToolDefinitions } from "./snapshot-tool-defs";
import { createModelGateway, type ModelTransport, type SecretResolver, validateTarget } from "./transport";

export type ModelCapabilities = {
	ready: boolean;
	models: string[];
	structuredOutput: "verified" | "failed" | "unavailable";
	toolUse: "verified" | "failed" | "untested";
	contextWindow: number | null;
	contextWindowSource: "user-hint" | "unknown";
	checkedAt: string;
	limitation: string;
};

type ProbeOptions = {
	signal?: AbortSignal;
	transport?: ModelTransport | undefined;
	resolveSecret?: SecretResolver | undefined;
	probeTools?: boolean | undefined;
	fresh?: boolean | undefined;
};

const cache = new Map<string, { expires: number; result: ModelCapabilities }>();
const readFileProbeTool = openAiToolDefinitions.filter((tool) => tool.function.name === "read_file");

const buildLimitation = ({ structuredOutput, toolUse }: Pick<ModelCapabilities, "structuredOutput" | "toolUse">) => {
	const notes: string[] = [];
	if (toolUse === "untested") notes.push("Tools are untested.");
	else if (toolUse === "failed") notes.push("Tool probe failed; reviews fall back to two-pass verification without tools.");
	if (structuredOutput === "failed") notes.push("Schema probe failed; select JSON or tool-less text mode and validate a smoke review.");
	notes.push("A context-window hint is not runtime verification.");
	return notes.join(" ");
};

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

/** sends a single read_file tool-call prompt with zero repository source. */
export const probeToolUse = async (
	target: ModelTarget,
	signal: AbortSignal,
	{ transport, resolveSecret }: ProbeOptions = {},
): Promise<"verified" | "failed" | "untested"> => {
	validateTarget(target);
	if (isAgentCliProvider(target.provider)) return "untested";
	const response = await createModelGateway({ transport, resolveSecret }).request(
		target,
		target.provider === "ollama" ? "/api/chat" : "/v1/chat/completions",
		toolChatBody(
			target,
			[{ role: "user", content: 'Call the read_file tool once with {"path":"probe.ts"} to inspect the file. Do not reply with plain text.' }],
			128,
			readFileProbeTool,
		),
		AbortSignal.any([signal, AbortSignal.timeout(Math.min(target.timeoutMs, 30_000))]),
	);
	const calls = responseToolCalls(response, target.provider);
	return calls.some((call) => call.name === "read_file" && typeof call.args.path === "string" && call.args.path.includes("probe.ts"))
		? "verified"
		: "failed";
};

const runStructuredProbe = async (target: ModelTarget, signal: AbortSignal, options: ProbeOptions): Promise<"verified" | "failed"> => {
	try {
		return await probeStructuredOutput(target, signal, options);
	} catch (error) {
		if (signal.aborted) throw error;
		return "failed";
	}
};

const runToolProbe = async (target: ModelTarget, signal: AbortSignal, options: ProbeOptions): Promise<"verified" | "failed" | "untested"> => {
	try {
		return await probeToolUse(target, signal, options);
	} catch (error) {
		if (signal.aborted) throw error;
		return "failed";
	}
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
	const { signal = new AbortController().signal, transport, probeTools, fresh } = options;
	validateTarget(target);
	const key = `${JSON.stringify(target)}:${probeTools ? "tools" : "base"}`;
	const cached = cache.get(key);
	if (!transport && !fresh && cached && cached.expires > Date.now()) return cached.result;
	const endpoint = await probeModel(target, { ...options, signal });
	const structuredOutput = endpoint.ready ? await runStructuredProbe(target, signal, options) : "unavailable";
	const toolUse = endpoint.ready && probeTools ? await runToolProbe(target, signal, options) : "untested";
	const result: ModelCapabilities = {
		...endpoint,
		structuredOutput,
		toolUse,
		contextWindow: target.contextWindow ?? null,
		contextWindowSource: target.contextWindow ? "user-hint" : "unknown",
		checkedAt: new Date().toISOString(),
		limitation: buildLimitation({ structuredOutput, toolUse }),
	};
	if (transport || fresh) return result;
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
