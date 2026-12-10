import type { Readable, Writable } from "node:stream";
import { McpJsonRpcIdSchema, McpJsonRpcRequestSchema, McpToolCallParamsSchema } from "@hunkyard/domain";
import { createMcpTools, type McpStore, type McpToolResult } from "./mcp-tools";

export type McpServerOptions = {
	includeOpen?: boolean | undefined;
	version?: string | undefined;
	input?: Readable | undefined;
	output?: Writable | undefined;
	log?: ((message: string) => void) | undefined;
	attachSignals?: boolean | undefined;
};

const supportedProtocols = new Set(["2025-06-18", "2025-03-26", "2024-11-05"]);

const rpcResult = (id: string | number | null, result: unknown) => ({ jsonrpc: "2.0", id, result });
const rpcError = (id: string | number | null, code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });

const writeMessage = (output: Writable, payload: unknown) => {
	output.write(`${JSON.stringify(payload)}\n`);
};

const negotiateProtocol = (params: Record<string, unknown> | undefined) => {
	const requested = typeof params?.protocolVersion === "string" ? params.protocolVersion : "";
	return supportedProtocols.has(requested) ? requested : "2024-11-05";
};

const callTool = async (tools: Map<string, ReturnType<typeof createMcpTools>[number]>, params: Record<string, unknown>): Promise<McpToolResult> => {
	const parsed = McpToolCallParamsSchema.safeParse(params);
	if (!parsed.success) return { isError: true, content: [{ type: "text", text: "Invalid tools/call parameters." }] };
	const tool = tools.get(parsed.data.name);
	if (!tool) return { isError: true, content: [{ type: "text", text: `Unknown tool: ${parsed.data.name}` }] };
	try {
		return await tool.call(parsed.data.arguments);
	} catch (error) {
		return { isError: true, content: [{ type: "text", text: error instanceof Error ? error.message : "Tool call failed." }] };
	}
};

const parseRequest = (line: string) => {
	let parsedJson: unknown;
	try {
		parsedJson = JSON.parse(line);
	} catch {
		return { error: rpcError(null, -32700, "Parse error") };
	}
	const request = McpJsonRpcRequestSchema.safeParse(parsedJson);
	if (!request.success) {
		const idResult = McpJsonRpcIdSchema.safeParse(parsedJson);
		return { error: rpcError(idResult.success ? (idResult.data.id ?? null) : null, -32600, "Invalid Request") };
	}
	return { request: request.data };
};

/** runs a newline-delimited JSON-RPC 2.0 MCP server over stdin/stdout until stdin closes. */
export const serveMcpStdio = async (store: McpStore, options: McpServerOptions = {}) => {
	const input = options.input ?? process.stdin;
	const output = options.output ?? process.stdout;
	const log = options.log ?? ((message: string) => console.error(message));
	const version = options.version ?? "0.2.0";
	const toolList = createMcpTools(store, { includeOpen: options.includeOpen });
	const toolsByName = new Map(toolList.map((tool) => [tool.name, tool]));

	const dispatch = async (method: string, id: string | number | null, params: Record<string, unknown> | undefined) => {
		if (method === "initialize") {
			return rpcResult(id, {
				protocolVersion: negotiateProtocol(params),
				capabilities: { tools: {} },
				serverInfo: { name: "hunkyard", version },
			});
		}
		if (method === "ping") return rpcResult(id, {});
		if (method === "tools/list") {
			return rpcResult(id, {
				tools: toolList.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
			});
		}
		if (method === "tools/call") return rpcResult(id, await callTool(toolsByName, params ?? {}));
		return rpcError(id, -32601, `Unsupported method: ${method}`);
	};

	const processLine = async (rawLine: string) => {
		const line = rawLine.trim();
		if (!line) return;
		const parsed = parseRequest(line);
		if (parsed.error) return writeMessage(output, parsed.error);
		const { id, method, params } = parsed.request;
		// JSON-RPC notifications omit `id` and must not receive a response on stdout.
		if (id === undefined) return;
		try {
			writeMessage(output, await dispatch(method, id, params));
		} catch (error) {
			const message = error instanceof Error ? error.message : "Internal MCP error";
			log(`hunkyard mcp error: ${message}`);
			writeMessage(output, rpcError(id, -32603, message));
		}
	};

	await new Promise<void>((resolve) => {
		let buffer = "";
		let chain = Promise.resolve();
		let finished = false;

		const enqueue = (line: string) => {
			chain = chain.then(() => processLine(line));
		};

		const shutdown = () => {
			if (finished) return;
			finished = true;
			if (buffer.trim()) {
				enqueue(buffer);
				buffer = "";
			}
			input.off("data", onData);
			input.off("end", onEnd);
			input.off("close", onEnd);
			if (options.attachSignals !== false) {
				process.off("SIGINT", onSignal);
				process.off("SIGTERM", onSignal);
			}
			void chain.finally(resolve);
		};

		const onData = (chunk: Buffer | string) => {
			buffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
			const lines = buffer.split(/\r?\n/);
			buffer = lines.pop() ?? "";
			for (const line of lines) enqueue(line);
		};

		const onEnd = () => shutdown();
		const onSignal = () => shutdown();

		input.on("data", onData);
		input.once("end", onEnd);
		input.once("close", onEnd);
		if (options.attachSignals !== false) {
			process.once("SIGINT", onSignal);
			process.once("SIGTERM", onSignal);
		}
		if (input.readableEnded) shutdown();
	});
};
