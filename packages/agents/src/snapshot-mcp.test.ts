import type { SnapshotToolExecutor, ToolCallRecord } from "@hunkyard/domain";
import { expect, test } from "vitest";
import { startSnapshotMcpServer } from "./snapshot-mcp";

const post = async (url: string, body: unknown, token?: string) => {
	const response = await fetch(url, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			...(token ? { authorization: `Bearer ${token}` } : {}),
		},
		body: JSON.stringify(body),
	});
	return { status: response.status, json: response.status === 202 ? null : await response.json() };
};

test("localhost MCP server enforces bearer token, exposes only the 5 read-only tools, enforces budget, and records calls", async () => {
	const recorded: ToolCallRecord[] = [];
	const executor: SnapshotToolExecutor = {
		call: async (name, args) => `${name}:${JSON.stringify(args)}`,
	};
	const server = await startSnapshotMcpServer(executor, { maxCalls: 2, onToolCall: (record) => recorded.push(record) });
	try {
		const unauth = await post(server.url, { jsonrpc: "2.0", id: 1, method: "tools/list" });
		expect(unauth.status).toBe(401);

		const init = await post(server.url, { jsonrpc: "2.0", id: 1, method: "initialize" }, server.token);
		expect(init.status).toBe(200);
		expect(init.json.result.serverInfo.name).toBe("hunkyard-snapshot");

		const list = await post(server.url, { jsonrpc: "2.0", id: 2, method: "tools/list" }, server.token);
		expect(list.json.result.tools.map((tool: { name: string }) => tool.name)).toEqual([
			"read_file",
			"find_definition",
			"find_references",
			"search",
			"list_dir",
		]);

		const okCall = await post(
			server.url,
			{ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "read_file", arguments: { path: "src/a.ts" } } },
			server.token,
		);
		expect(okCall.json.result.content[0].text).toContain("read_file");

		const unknownCall = await post(
			server.url,
			{ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "bash", arguments: { cmd: "rm -rf /" } } },
			server.token,
		);
		expect(unknownCall.json.result.isError).toBe(true);

		await post(server.url, { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "list_dir", arguments: {} } }, server.token);
		const overBudget = await post(
			server.url,
			{ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "search", arguments: { text: "foo" } } },
			server.token,
		);
		expect(overBudget.json.result.isError).toBe(true);
		expect(overBudget.json.result.content[0].text).toContain("budget");
		expect(recorded).toHaveLength(3);
		expect(recorded.map((entry) => entry.ok)).toEqual([true, true, false]);
	} finally {
		await server.close();
	}
});
