import type { ModelTarget, SnapshotToolExecutor, ToolCallRecord } from "@hunkyard/domain";
import { chatBody, toolChatBody } from "./requests";
import type { ReviewProgress } from "./review-agent";
import { type ModelToolCall, reportedUsage, responseText, responseToolCalls } from "./review-output";
import type { ReviewMessage } from "./review-prompt";
import { openAiToolDefinitions, parseToolName, sanitizeToolArgs } from "./snapshot-tool-defs";

export type ToolLoopContext = {
	target: ModelTarget;
	tools: SnapshotToolExecutor;
	maxCalls: number;
	deadline: AbortSignal;
	schema?: Record<string, unknown> | undefined;
	reserve: (messages: ReviewMessage[]) => void;
	request: (path: string, body: unknown) => Promise<unknown>;
	onUsage?: ((input: number | undefined, output: number | undefined) => void) | undefined;
	onProgress?: ((progress: ReviewProgress) => Promise<void> | void) | undefined;
	onToolCall?: ((record: ToolCallRecord) => void) | undefined;
};

const maxToolRounds = 3;

const executeToolCall = async (
	call: ModelToolCall,
	tools: SnapshotToolExecutor,
	remaining: number,
	onToolCall?: (record: ToolCallRecord) => void,
) => {
	const name = parseToolName(call.name);
	if (!name) return `Unknown tool "${call.name}". Only read_file, find_definition, find_references, search and list_dir are available.`;
	if (remaining <= 0) {
		onToolCall?.({ tool: name, args: sanitizeToolArgs(call.args), resultBytes: 0, durationMs: 0, ok: false });
		return "Tool call budget exhausted. Return your final JSON findings now.";
	}
	const started = performance.now();
	try {
		const output = await tools.call(name, call.args);
		onToolCall?.({
			tool: name,
			args: sanitizeToolArgs(call.args),
			resultBytes: Buffer.byteLength(output),
			durationMs: Math.round(performance.now() - started),
			ok: true,
		});
		return output;
	} catch (error) {
		const message = error instanceof Error ? error.message : "Tool call failed.";
		onToolCall?.({
			tool: name,
			args: sanitizeToolArgs(call.args),
			resultBytes: Buffer.byteLength(message),
			durationMs: Math.round(performance.now() - started),
			ok: false,
		});
		return `Tool error: ${message}`;
	}
};

const toolReplyMessage = (provider: ModelTarget["provider"], call: ModelToolCall, content: string): ReviewMessage =>
	provider === "ollama" ? { role: "tool", content } : { role: "tool", tool_call_id: call.id, content };

/** runs bounded read-only tool rounds and returns the final assistant text plus full transcript. */
export const runToolLoop = async (
	ctx: ToolLoopContext,
	initialMessages: ReviewMessage[],
): Promise<{ raw: string | null; messages: ReviewMessage[] }> => {
	const path = ctx.target.provider === "ollama" ? "/api/chat" : "/v1/chat/completions";
	const messages = [...initialMessages];
	let callsUsed = 0;

	for (let round = 0; round < maxToolRounds; round += 1) {
		ctx.deadline.throwIfAborted();
		ctx.reserve(messages);
		await ctx.onProgress?.({ stage: round === 0 ? "request" : "tool", attempt: round + 1 });
		const allowTools = callsUsed < ctx.maxCalls && round < maxToolRounds - 1;
		const body = allowTools
			? toolChatBody(ctx.target, messages, ctx.target.maxTokens, openAiToolDefinitions)
			: chatBody(ctx.target, messages, ctx.target.maxTokens, ctx.schema);
		const response = await ctx.request(path, body);
		ctx.onUsage?.(...reportedUsage(response, ctx.target.provider));
		const calls = allowTools ? responseToolCalls(response, ctx.target.provider) : [];
		if (!calls.length) {
			await ctx.onProgress?.({ stage: "response", attempt: round + 1 });
			return { raw: responseText(response, ctx.target.provider), messages };
		}
		messages.push({
			role: "assistant",
			content: responseText(response, ctx.target.provider) ?? "",
			tool_calls: calls.map((call) => call.raw),
		});
		for (const call of calls) {
			const output = await executeToolCall(call, ctx.tools, ctx.maxCalls - callsUsed, ctx.onToolCall);
			callsUsed += 1;
			messages.push(toolReplyMessage(ctx.target.provider, call, output));
		}
	}
	return { raw: null, messages };
};
