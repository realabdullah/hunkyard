import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PassThrough } from "node:stream";
import { createReviewService } from "@hunkyard/core";
import { emptyInteraction, HandoffPayloadSchema, type ModelTarget } from "@hunkyard/domain";
import { captureSnapshot, captureStaged, ensureLocalExcludes } from "@hunkyard/git";
import { createRuntime } from "@hunkyard/server/runtime";
import { createSqliteSessionStore } from "@hunkyard/storage";
import { createGitFixture } from "@hunkyard/testing";
import { describe, expect, it } from "vitest";
import { serveMcpStdio } from "./mcp-server";

const cliEntry = resolve("apps/cli/src/index.ts");

type JsonRpcResponse = {
	jsonrpc: string;
	id: string | number | null;
	result?: Record<string, unknown>;
	error?: { code: number; message: string };
};

const toolResult = (response: JsonRpcResponse | undefined) => {
	if (!response?.result) throw new Error("Missing JSON-RPC result");
	return response.result as { isError?: boolean; content: { text: string }[] };
};

const toolText = (response: JsonRpcResponse | undefined, index = 0) => toolResult(response).content[index]!.text;

const runMcpSubprocess = async (args: string[], configFile: string, requests: unknown[]) => {
	const child = spawn(process.execPath, ["--import", "tsx", cliEntry, "mcp", ...args], {
		env: { ...process.env, HUNKYARD_USER_CONFIG: configFile },
		stdio: ["pipe", "pipe", "pipe"],
	});
	let stdout = "";
	let stderr = "";
	child.stdout.on("data", (chunk) => {
		stdout += String(chunk);
	});
	child.stderr.on("data", (chunk) => {
		stderr += String(chunk);
	});
	const exited = new Promise<number | null>((resolveExit, reject) => {
		child.once("exit", (code) => resolveExit(code));
		child.once("error", reject);
	});
	for (const request of requests) {
		child.stdin.write(`${JSON.stringify(request)}\n`);
	}
	child.stdin.end();
	const code = await exited;
	const lines = stdout
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean);
	const responses = lines.map((line) => JSON.parse(line) as JsonRpcResponse);
	return { code, stdout, stderr, lines, responses };
};

const createMcpFixture = async () => {
	const fixture = await createGitFixture();
	await ensureLocalExcludes(fixture.root);
	const configDir = await mkdtemp(join(tmpdir(), "hunkyard-mcp-test-"));
	const configFile = join(configDir, "config.json");
	await writeFile(join(fixture.root, "src.ts"), "export const key = 'sk-source1234567890abcd';\nexport const fn = (a: number) => a + 1;\n");
	await fixture.git("add", "src.ts");
	const target: ModelTarget = {
		provider: "ollama",
		model: "fixture",
		endpoint: "http://127.0.0.1:11434",
		repository: fixture.root,
		privacy: "local-only",
		cloudConsent: false,
		timeoutMs: 1000,
		maxTokens: 2000,
	};
	const policyHash = createHash("sha256")
		.update(JSON.stringify({ version: 1, instructions: [], sources: [], exclusions: [] }))
		.digest("hex");
	const service = createReviewService({
		root: fixture.root,
		store: createSqliteSessionStore(fixture.root),
		captureStaged,
		capture: captureSnapshot,
		loadTarget: async () => target,
		resolvePolicy: async () => ({ version: 1, hash: policyHash, instructions: [], sources: [], exclusions: [] }),
		respond: async () => ({ text: "Avoid leaking sk-reply1234567890abcd in answers.", target }),
		agent: {
			review: async () => [
				{
					file: "src.ts",
					line: 1,
					side: "new",
					severity: "critical",
					title: "Committed API key sk-title1234567890abc",
					explanation: "Found password='secret_value_1234' in source.",
					evidence: "export const key = 'sk-source1234567890abcd';",
					recommendation: "Move secret out of source.",
				},
				{
					file: "src.ts",
					line: 2,
					side: "new",
					severity: "high",
					title: "Unreviewed open finding",
					explanation: "Open explanation with ghp_1234567890abcdefghij",
					evidence: "export const fn = (a: number) => a + 1;",
					recommendation: "Guard negative numbers.",
				},
				{
					file: "src.ts",
					line: 2,
					side: "new",
					severity: "low",
					title: "Fixed finding",
					explanation: "Already fixed",
					evidence: "export const fn = (a: number) => a + 1;",
					recommendation: "None",
				},
				{
					file: "src.ts",
					line: 2,
					side: "new",
					severity: "info",
					title: "Dismissed finding",
					explanation: "False positive",
					evidence: "export const fn = (a: number) => a + 1;",
					recommendation: "Ignore",
				},
			],
		},
	});

	const started = await service.start();
	await service.execute(started.id);
	const session = await service.get(started.id);
	if (!session || session.findings.length < 4) throw new Error("Missing seeded findings.");

	const runId = session.runId ?? session.id;
	const [accepted, open, fixed, dismissed] = session.findings;
	let state = await service.interaction.read(session.id);
	state = await service.interaction.transition(session.id, accepted!.id, {
		revision: state.revision,
		runId,
		status: "accepted",
		note: "Confirmed with sk-note1234567890abcd",
	});
	state = await service.interaction.transition(session.id, fixed!.id, {
		revision: state.revision,
		runId,
		status: "fixed",
	});
	state = await service.interaction.transition(session.id, dismissed!.id, {
		revision: state.revision,
		runId,
		status: "dismissed",
		reason: "false-positive",
	});
	state = await service.interaction.message(session.id, {
		revision: state.revision,
		runId,
		findingId: accepted!.id,
		text: "How should we rotate sk-question123456789?",
		kind: "question",
		citations: [{ runId, snapshotId: session.snapshot.id, findingId: accepted!.id }],
	});
	await service.interaction.walkthrough(session.id, {
		action: "note",
		revision: state.revision,
		snapshotId: session.snapshot.id,
		path: "src.ts",
		side: "new",
		line: 2,
		text: "Add unit test for negative inputs.",
	});

	return {
		...fixture,
		configFile,
		session,
		accepted: accepted!,
		open: open!,
		dispose: async () => {
			await fixture.dispose();
			await rm(configDir, { recursive: true, force: true });
		},
	};
};

describe("hunkyard mcp stdio server", () => {
	it("exposes 4 read-only tools over JSON-RPC stdio, gates open findings by default, redacts secrets, and exits on EOF", async () => {
		const f = await createMcpFixture();
		try {
			const beforeStatus = await f.git("status", "--porcelain");
			const beforeExclude = await readFile(join(f.root, ".git/info/exclude"), "utf8");
			const defaultRun = await runMcpSubprocess(["--repo", f.root], f.configFile, [
				{ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05" } },
				{ jsonrpc: "2.0", method: "notifications/initialized" },
				{ jsonrpc: "2.0", id: 2, method: "ping" },
				{ jsonrpc: "2.0", id: 3, method: "tools/list" },
				{ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "list_sessions", arguments: {} } },
				{ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "get_handoff", arguments: { sessionId: "latest" } } },
				{ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "get_handoff", arguments: { status: "open" } } },
				{ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "list_findings", arguments: {} } },
				{ jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "list_findings", arguments: { status: "open" } } },
				{ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "get_finding_detail", arguments: { findingId: f.accepted.id } } },
				{ jsonrpc: "2.0", id: 10, method: "tools/call", params: { name: "get_finding_detail", arguments: { findingId: f.open.id } } },
			]);

			expect(defaultRun.code).toBe(0);
			// Every stdout line is JSON and notifications/initialized produced no response (10 requests with id => 10 lines).
			expect(defaultRun.responses).toHaveLength(10);
			expect(defaultRun.stdout.trimEnd().split("\n")).toHaveLength(10);

			const byId = new Map(defaultRun.responses.map((response) => [response.id, response]));
			expect(byId.get(1)?.result).toMatchObject({ protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "hunkyard" } });
			expect(byId.get(2)?.result).toEqual({});

			const tools = (byId.get(3)!.result as { tools: { name: string }[] }).tools.map((tool) => tool.name);
			expect(tools).toEqual(["list_sessions", "get_handoff", "list_findings", "get_finding_detail"]);

			const sessionsContent = toolText(byId.get(4));
			const sessionsParsed = JSON.parse(sessionsContent) as {
				sessions: {
					sessionId: string;
					findings: { total: number; accepted: number; open: number; fixed: number; dismissed: number };
					notesCount: number;
				}[];
			};
			expect(sessionsParsed.sessions[0]).toMatchObject({
				sessionId: f.session.id,
				findings: { total: 4, accepted: 1, open: 1, fixed: 1, dismissed: 1 },
				notesCount: 1,
			});
			expect(sessionsContent).not.toContain("sk-source1234567890abcd");

			const handoffResult = toolResult(byId.get(5));
			expect(handoffResult.isError).toBeUndefined();
			const markdown = handoffResult.content[0]!.text;
			const handoffJson = HandoffPayloadSchema.parse(JSON.parse(handoffResult.content[1]!.text));
			expect(handoffJson.findings.map((entry) => entry.id)).toEqual([f.accepted.id]);
			expect(handoffJson.notes).toHaveLength(1);
			expect(markdown).toContain("## src.ts");
			expect(markdown).toContain("Move secret out of source.");
			expect(markdown).toContain("Add unit test for negative inputs.");
			expect(markdown).not.toContain("Unreviewed open finding");

			expect(toolResult(byId.get(6)).isError).toBe(true);

			const listed = JSON.parse(toolText(byId.get(7))) as {
				findings: { id: string }[];
			};
			expect(listed.findings.map((entry) => entry.id)).toEqual([f.accepted.id]);

			expect(toolResult(byId.get(8)).isError).toBe(true);

			const detailText = toolText(byId.get(9));
			const detail = JSON.parse(detailText) as {
				id: string;
				disposition: { status: string; note: string };
				thread: { actor: string; text: string }[];
			};
			expect(detail.id).toBe(f.accepted.id);
			expect(detail.disposition.status).toBe("accepted");
			expect(detail.thread.map((entry) => entry.actor)).toEqual(["user", "assistant"]);
			expect(detailText).toContain("[REDACTED]");
			expect(detailText).not.toContain("sk-source1234567890abcd");
			expect(detailText).not.toContain("sk-title1234567890abc");
			expect(detailText).not.toContain("secret_value_1234");
			expect(detailText).not.toContain("sk-note1234567890abcd");
			expect(detailText).not.toContain("sk-question123456789");
			expect(detailText).not.toContain("sk-reply1234567890abcd");

			expect(toolResult(byId.get(10)).isError).toBe(true);
			expect(await f.git("status", "--porcelain")).toBe(beforeStatus);
			expect(await readFile(join(f.root, ".git/info/exclude"), "utf8")).toBe(beforeExclude);

			// Runs read-only concurrently alongside an active writer runtime without lease conflict.
			const writer = await createRuntime(f.root, { writer: true });
			let openAllowed: Awaited<ReturnType<typeof runMcpSubprocess>>;
			try {
				openAllowed = await runMcpSubprocess(["--repo", f.root, "--include-open"], f.configFile, [
					{ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_handoff", arguments: {} } },
					{
						jsonrpc: "2.0",
						id: 2,
						method: "tools/call",
						params: { name: "list_findings", arguments: { status: "open", severity: "high", file: "src.ts" } },
					},
					{ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "get_finding_detail", arguments: { findingId: f.open.id } } },
				]);
			} finally {
				await writer.close();
			}
			expect(openAllowed.code).toBe(0);
			const openHandoff = HandoffPayloadSchema.parse(JSON.parse(toolText(openAllowed.responses[0], 1)));
			expect(openHandoff.statusFilter).toBe("all");
			expect(openHandoff.findings.map((entry) => entry.id)).toEqual([f.accepted.id, f.open.id]);

			const openList = JSON.parse(toolText(openAllowed.responses[1])) as {
				findings: { id: string }[];
			};
			expect(openList.findings.map((entry) => entry.id)).toEqual([f.open.id]);

			const openDetailText = toolText(openAllowed.responses[2]);
			expect(openDetailText).toContain("Unreviewed open finding");
			expect(openDetailText).not.toContain("ghp_1234567890abcdefghij");
		} finally {
			await f.dispose();
		}
	}, 25_000);

	it("handles chunked stdin, JSON-RPC errors, unknown tools, and empty repositories cleanly", async () => {
		const input = new PassThrough();
		const output = new PassThrough();
		let rawOut = "";
		output.on("data", (chunk) => {
			rawOut += String(chunk);
		});

		const done = serveMcpStdio(
			{
				listSessions: async () => [],
				getSession: async () => null,
				readInteraction: async (id) => emptyInteraction(id),
			},
			{ input, output, attachSignals: false },
		);

		input.write("{bad json}\n");
		input.write('{"jsonrpc":"2.0","id":1,"method":"unknown/method"}\n');
		input.write('{"jsonrpc":"2.0","id":2,');
		input.write('"method":"tools/call","params":{"name":"nope"}}\n');
		input.write('{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"list_sessions","arguments":{}}}\n');
		input.write('{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"get_handoff","arguments":{}}}\n');
		input.end();

		await done;
		const parsed = rawOut
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line) as JsonRpcResponse);
		expect(parsed).toHaveLength(5);
		expect(parsed[0]?.error?.code).toBe(-32700);
		expect(parsed[1]?.error?.code).toBe(-32601);
		expect(toolResult(parsed[2]).isError).toBe(true);
		expect(JSON.parse(toolText(parsed[3]))).toEqual({ sessions: [] });
		expect(toolResult(parsed[4]).isError).toBe(true);
	});
});
