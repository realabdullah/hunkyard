import { z } from "zod";

const tokenCount = z.number().int().nonnegative();

const OllamaToolCallSchema = z.object({
	function: z.object({
		name: z.string(),
		arguments: z.union([z.record(z.string(), z.unknown()), z.string()]),
	}),
});

export const OllamaChatSchema = z.object({
	message: z.object({
		content: z.string().default(""),
		tool_calls: z.array(OllamaToolCallSchema).optional(),
	}),
	done_reason: z.string().optional(),
});
export const OllamaChatChunkSchema = z.union([
	z.object({ error: z.string() }),
	z.object({
		message: z.object({ content: z.string() }).optional(),
		done: z.boolean(),
		done_reason: z.string().optional(),
	}),
]);
export const OllamaModelsSchema = z.object({ models: z.array(z.object({ name: z.string() })) });

const OpenAIToolCallSchema = z.object({
	id: z.string(),
	type: z.literal("function").optional(),
	function: z.object({
		name: z.string(),
		arguments: z.string(),
	}),
});

export const OpenAIChatSchema = z.object({
	choices: z
		.array(
			z.object({
				message: z.object({
					content: z.string().nullable().optional(),
					tool_calls: z.array(OpenAIToolCallSchema).optional(),
				}),
				finish_reason: z.string().optional(),
			}),
		)
		.min(1),
});
export const OpenAIChatChunkSchema = z.union([
	z.object({ error: z.object({ message: z.string() }) }),
	z.object({
		choices: z.array(
			z.object({
				delta: z.object({ content: z.string().nullish() }).optional(),
				finish_reason: z.string().nullish(),
			}),
		),
	}),
]);
export const OpenAIModelsSchema = z.object({ data: z.array(z.object({ id: z.string() })) });

export const AgentCliChatBodySchema = z.object({
	messages: z.array(z.object({ role: z.string(), content: z.string() })).min(1),
});
export const ClaudeCliResultSchema = z.object({
	type: z.literal("result"),
	is_error: z.boolean(),
	result: z.string(),
	usage: z
		.object({
			input_tokens: tokenCount,
			output_tokens: tokenCount,
			cache_read_input_tokens: tokenCount.optional(),
			cache_creation_input_tokens: tokenCount.optional(),
		})
		.optional(),
});
export const CodexCliEventSchema = z.union([
	z.object({
		type: z.literal("item.completed"),
		item: z.object({ type: z.literal("agent_message"), text: z.string() }),
	}),
	z.object({
		type: z.literal("turn.completed"),
		usage: z.object({ input_tokens: tokenCount, output_tokens: tokenCount }),
	}),
	z.object({ type: z.literal("turn.failed"), error: z.object({ message: z.string() }) }),
	z.object({ type: z.literal("error"), message: z.string() }),
]);
export const CodexCliModelCatalogSchema = z.object({
	models: z.array(z.object({ slug: z.string(), visibility: z.string(), priority: z.number() })),
});

const reportedCount = tokenCount.optional().catch(undefined);
export const OllamaUsageSchema = z.object({ prompt_eval_count: reportedCount, eval_count: reportedCount });
export const OpenAIUsageSchema = z.object({
	usage: z.object({ prompt_tokens: reportedCount, completion_tokens: reportedCount }).optional().catch(undefined),
});
