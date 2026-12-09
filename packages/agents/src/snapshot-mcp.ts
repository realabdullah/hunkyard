import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { SnapshotToolExecutor, ToolCallRecord } from "@hunkyard/domain";
import { parseToolName, sanitizeToolArgs, snapshotToolDefinitions } from "./snapshot-tool-defs";

export type SnapshotMcpServer = {
	url: string;
	token: string;
	close: () => Promise<void>;
};

type JsonRpcRequest = {
	jsonrpc?: string;
	id?: string | number | null;
	method?: string;
	params?: Record<string, unknown>;
};

const maxBodyBytes = 64 * 1024;
const defaultMaxCalls = 12;

const hasBearer = (header: string | undefined, expected: string) => {
	if (!header?.startsWith("Bearer ")) return false;
	const actual = Buffer.from(header.slice(7));
	const target = Buffer.from(expected);
	return actual.length === target.length && timingSafeEqual(actual, target);
};

const readJsonBody = (request: IncomingMessage) =>
	new Promise<JsonRpcRequest>((resolve, reject) => {
		let size = 0;
		const chunks: Buffer[] = [];
		request.on("data", (chunk: Buffer) => {
			size += chunk.length;
			if (size > maxBodyBytes) {
				reject(new Error("Request too large."));
				request.destroy();
				return;
			}
			chunks.push(chunk);
		});
		request.on("end", () => {
			try {
				resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")) as JsonRpcRequest);
			} catch {
				reject(new Error("Invalid JSON-RPC payload."));
			}
		});
		request.on("error", reject);
	});

const writeJson = (response: ServerResponse, status: number, payload: unknown) => {
	const body = JSON.stringify(payload);
	response.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
	response.end(body);
};

const rpcResult = (id: string | number | null | undefined, result: unknown) => ({ jsonrpc: "2.0", id: id ?? null, result });
const rpcError = (id: string | number | null | undefined, code: number, message: string) => ({
	jsonrpc: "2.0",
	id: id ?? null,
	error: { code, message },
});

const mcpToolsList = () => ({
	tools: snapshotToolDefinitions.map((tool) => ({
		name: tool.name,
		description: tool.description,
		inputSchema: tool.parameters,
	})),
});

/** starts an ephemeral localhost-only MCP HTTP server exposing only the 5 read-only frozen-snapshot tools. */
export const startSnapshotMcpServer = async (
	tools: SnapshotToolExecutor,
	options: { maxCalls?: number | undefined; onToolCall?: ((record: ToolCallRecord) => void) | undefined } = {},
): Promise<SnapshotMcpServer> => {
	const token = randomBytes(24).toString("hex");
	const maxCalls = options.maxCalls ?? defaultMaxCalls;
	let calls = 0;

	const handleToolCall = async (params: Record<string, unknown>) => {
		const rawName = typeof params.name === "string" ? params.name : "";
		const name = parseToolName(rawName);
		if (!name) return { isError: true, content: [{ type: "text", text: `Unknown tool: ${rawName}` }] };
		const args = params.arguments && typeof params.arguments === "object" ? (params.arguments as Record<string, unknown>) : {};
		if (calls >= maxCalls) {
			options.onToolCall?.({ tool: name, args: sanitizeToolArgs(args), resultBytes: 0, durationMs: 0, ok: false });
			return { isError: true, content: [{ type: "text", text: `Tool call budget (${maxCalls}) exhausted.` }] };
		}
		calls += 1;
		const started = performance.now();
		try {
			const text = await tools.call(name, args);
			options.onToolCall?.({
				tool: name,
				args: sanitizeToolArgs(args),
				resultBytes: Buffer.byteLength(text),
				durationMs: Math.round(performance.now() - started),
				ok: true,
			});
			return { content: [{ type: "text", text }] };
		} catch (error) {
			const message = error instanceof Error ? error.message : "Tool call failed.";
			options.onToolCall?.({
				tool: name,
				args: sanitizeToolArgs(args),
				resultBytes: Buffer.byteLength(message),
				durationMs: Math.round(performance.now() - started),
				ok: false,
			});
			return { isError: true, content: [{ type: "text", text: message }] };
		}
	};

	const dispatch = async (message: JsonRpcRequest) => {
		if (message.method === "initialize")
			return rpcResult(message.id, {
				protocolVersion: "2024-11-05",
				capabilities: { tools: {} },
				serverInfo: { name: "hunkyard-snapshot", version: "1.0.0" },
			});
		if (message.method === "tools/list") return rpcResult(message.id, mcpToolsList());
		if (message.method === "tools/call") return rpcResult(message.id, await handleToolCall(message.params ?? {}));
		if (message.method === "ping") return rpcResult(message.id, {});
		return rpcError(message.id, -32601, `Unsupported method: ${message.method ?? "unknown"}`);
	};

	const server = createServer(async (request, response) => {
		if (request.method !== "POST" || request.url !== "/mcp") {
			writeJson(response, 404, { error: "Not found" });
			return;
		}
		if (!hasBearer(request.headers.authorization, token)) {
			writeJson(response, 401, { error: "Unauthorized" });
			return;
		}
		try {
			const message = await readJsonBody(request);
			if (message.method?.startsWith("notifications/")) {
				response.writeHead(202).end();
				return;
			}
			writeJson(response, 200, await dispatch(message));
		} catch (error) {
			writeJson(response, 400, rpcError(null, -32700, error instanceof Error ? error.message : "Bad request"));
		}
	});

	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => resolve());
	});
	const address = server.address() as AddressInfo;
	return {
		url: `http://127.0.0.1:${address.port}/mcp`,
		token,
		close: () =>
			new Promise<void>((resolve) => {
				server.close(() => resolve());
			}),
	};
};
