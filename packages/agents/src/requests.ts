import type { ModelTarget } from "@hunkyard/domain";

type Message = { role: string; content: string | null; tool_calls?: unknown[]; tool_call_id?: string };
type Mode = "schema" | "json" | "text";
type BodyOptions = { maxTokens: number; stream: boolean; format: Record<string, unknown>; tools?: readonly unknown[] };

const ollamaFormat = (mode: Mode, schema: Record<string, unknown>) => {
	if (mode === "text") return {};
	return { format: mode === "schema" ? schema : "json" };
};

const responseFormat = (mode: Mode, schema: Record<string, unknown>) => {
	if (mode === "text") return {};
	if (mode === "json") return { response_format: { type: "json_object" } };
	return { response_format: { type: "json_schema", json_schema: { name: "hunkyard", strict: true, schema } } };
};

const ollamaBody = (target: ModelTarget, messages: Message[], { maxTokens, stream, format, tools }: BodyOptions) => {
	return {
		model: target.model,
		messages,
		stream,
		...format,
		...(tools?.length ? { tools } : {}),
		options: {
			num_predict: maxTokens,
			temperature: target.temperature ?? 0,
			top_p: target.topP ?? 1,
			...(target.contextWindow ? { num_ctx: target.contextWindow } : {}),
		},
	};
};

const chatCompletionsBody = (target: ModelTarget, messages: Message[], { maxTokens, stream, format, tools }: BodyOptions) => {
	const thinking = target.provider === "deepseek" ? { thinking: { type: "disabled" } } : {};
	const tokenLimit = target.provider === "openai" ? { store: false, max_completion_tokens: maxTokens } : { max_tokens: maxTokens };
	return {
		model: target.model,
		messages,
		stream,
		...thinking,
		...tokenLimit,
		temperature: target.temperature ?? 0,
		top_p: target.topP ?? 1,
		...(tools?.length ? { tools } : {}),
		...format,
	};
};

export const chatBody = (target: ModelTarget, messages: Message[], maxTokens: number, schema?: Record<string, unknown>, stream = false): unknown => {
	const mode: Mode = schema ? "schema" : (target.structuredOutput ?? "json");
	if (target.provider === "deepseek" && mode === "schema")
		throw new Error("DeepSeek Chat Completions uses JSON mode; select structured-output json.");
	const outputSchema = schema ?? {
		type: "object",
		additionalProperties: false,
		required: ["findings"],
		properties: {
			findings: {
				type: "array",
				items: {
					type: "object",
					additionalProperties: false,
					required: ["file", "line", "side", "severity", "title", "explanation", "evidence", "recommendation", "confidence"],
					properties: {
						file: { type: "string" },
						line: { type: "integer", minimum: 1 },
						side: { type: "string", enum: ["old", "new"] },
						severity: {
							type: "string",
							enum: ["critical", "high", "medium", "low", "info", "major", "minor"],
						},
						title: { type: "string" },
						explanation: { type: "string" },
						evidence: { type: "string" },
						recommendation: { type: "string" },
						confidence: { type: "string", enum: ["low", "medium", "high"] },
					},
				},
			},
		},
	};
	if (target.provider === "ollama") return ollamaBody(target, messages, { maxTokens, stream, format: ollamaFormat(mode, outputSchema) });
	return chatCompletionsBody(target, messages, { maxTokens, stream, format: responseFormat(mode, outputSchema) });
};

export const verifierOutputSchema: Record<string, unknown> = {
	type: "object",
	additionalProperties: false,
	required: ["accepted"],
	properties: {
		accepted: { type: "array", items: { type: "integer", minimum: 0 } },
	},
};

/** builds a tool-enabled chat body; omits response_format while tools are attached for cross-provider compatibility. */
export const toolChatBody = (target: ModelTarget, messages: Message[], maxTokens: number, tools: readonly unknown[]): unknown => {
	if (target.provider === "ollama") return ollamaBody(target, messages, { maxTokens, stream: false, format: {}, tools });
	return chatCompletionsBody(target, messages, { maxTokens, stream: false, format: {}, tools });
};
