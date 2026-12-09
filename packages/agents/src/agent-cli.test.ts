import { chmod, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { updateConfig } from "@hunkyard/context";
import { ModelTargetSchema, providerDefaults, validateTarget } from "@hunkyard/domain";
import { fixtureSnapshot } from "@hunkyard/testing";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { inspectAgentCli } from "./agent-cli";
import { listModels } from "./capabilities";
import { createCorrectnessReviewer } from "./correctness-reviewer";
import { createModelGateway } from "./transport";

const cliTarget = (provider: "claude-code" | "codex") =>
	ModelTargetSchema.parse({
		provider,
		model: provider === "codex" ? "fixture-model" : providerDefaults[provider].model,
		endpoint: providerDefaults[provider].endpoint,
		privacy: "cloud-allowed",
		cloudConsent: true,
		approvedHostedOrigins: [providerDefaults[provider].endpoint],
		repository: "fixture",
	});

type Recorded = { argv: string[]; env: Record<string, string>; cwd: string; stdin: string };
let fixtures: string;
const record = () => join(fixtures, "record.json");
const readRecord = async (): Promise<Recorded> => JSON.parse(await readFile(record(), "utf8"));
const runFolders = async () => (await readdir(tmpdir())).filter((name) => name.startsWith("hunkyard-cli-"));

/** Writes a stand-in for a CLI that records how it was started, then runs `body`; on Windows it sits behind an npm-style .cmd shim. */
const fakeCli = async (name: string, body: string) => {
	const windows = process.platform === "win32";
	const path = join(fixtures, windows ? `${name}.js` : name);
	await writeFile(
		path,
		`#!/usr/bin/env node
const fs = require('node:fs');
let stdin = '';
process.stdin.on('data', (chunk) => (stdin += chunk));
process.stdin.on('end', () => {
  fs.writeFileSync(${JSON.stringify(record())}, JSON.stringify({ argv: process.argv.slice(2), env: process.env, cwd: process.cwd(), stdin }));
  ${body}
});
`,
	);
	await chmod(path, 0o755);
	if (!windows) return path;
	const shim = join(fixtures, `${name}.cmd`);
	await writeFile(shim, `@ECHO off\r\n"node" "%~dp0\\${name}.js" %*\r\n`);
	return shim;
};

beforeEach(async () => {
	fixtures = await mkdtemp(join(tmpdir(), "hunkyard-fake-cli-"));
	vi.stubEnv("ANTHROPIC_BASE_URL", "https://elsewhere.test");
	vi.stubEnv("OPENAI_API_KEY", "must-not-leak");
	vi.stubEnv("CLAUDE_CODE_OAUTH_TOKEN", undefined);
});
afterEach(async () => {
	vi.unstubAllEnvs();
	await rm(fixtures, { recursive: true, force: true });
});

test("agent CLI providers need cloud mode, repository consent and their own vendor origin", () => {
	for (const provider of ["claude-code", "codex"] as const) {
		const target = cliTarget(provider);
		expect(validateTarget(target).origin).toBe(providerDefaults[provider].endpoint);
		for (const update of [
			{ privacy: "local-only" as const },
			{ cloudConsent: false },
			{ approvedHostedOrigins: [] },
			{ endpoint: "https://openrouter.ai/api/v1" },
			{ endpoint: "http://127.0.0.1:11434" },
			{ endpoint: `${target.endpoint}/v1` },
		])
			expect(() => validateTarget({ ...target, ...update })).toThrow();
	}
});

test("Claude Code runs tool-less in a throwaway home with a scrubbed environment, then leaves nothing behind", async () => {
	vi.stubEnv(
		"HUNKYARD_CLAUDE_CODE_BIN",
		await fakeCli(
			"claude",
			`process.stdout.write(JSON.stringify({ type: 'result', is_error: false, result: '\`\`\`json\\n{"findings":[]}\\n\`\`\`', usage: { input_tokens: 10, cache_read_input_tokens: 5, output_tokens: 3 } }));`,
		),
	);
	const before = await runFolders();
	let requests = 0;
	const gateway = createModelGateway({
		transport: async () => {
			requests++;
			return {};
		},
		resolveSecret: async () => "stored-token",
	});
	const response = await gateway.request(
		cliTarget("claude-code"),
		"/v1/chat/completions",
		{
			messages: [
				{ role: "system", content: "Review rules" },
				{ role: "user", content: "Frozen diff" },
			],
		},
		new AbortController().signal,
	);
	expect(response).toMatchObject({
		choices: [{ message: { content: '{"findings":[]}' } }],
		usage: { prompt_tokens: 15, completion_tokens: 3 },
	});
	const run = await readRecord();
	expect(run.argv).toEqual(expect.arrayContaining(["-p", "--tools", "", "--no-session-persistence", "--strict-mcp-config"]));
	expect(run.argv[run.argv.indexOf("--system-prompt") + 1]).toBe("Review rules");
	expect(run.stdin).toBe("Frozen diff");
	expect(run.cwd).toMatch(/hunkyard-cli-[^/\\]+[/\\]cwd$/);
	expect(run.env.HOME).toBe(run.cwd.replace(/cwd$/, "home"));
	expect(run.env.CLAUDE_CONFIG_DIR?.startsWith(run.env.HOME ?? "-")).toBe(true);
	expect(run.env.CLAUDE_CODE_OAUTH_TOKEN).toBe("stored-token");
	expect(run.env.ANTHROPIC_BASE_URL).toBeUndefined();
	expect(run.env.OPENAI_API_KEY).toBeUndefined();
	expect(await runFolders()).toEqual(before);
	expect(requests).toBe(0);
});

test("Claude Code without a token, or in local-only mode, never starts", async () => {
	vi.stubEnv("HUNKYARD_CLAUDE_CODE_BIN", await fakeCli("claude", ""));
	const gateway = createModelGateway({ resolveSecret: async () => undefined });
	const body = { messages: [{ role: "user", content: "Frozen diff" }] };
	const signal = new AbortController().signal;
	await expect(gateway.request(cliTarget("claude-code"), "/v1/chat/completions", body, signal)).rejects.toThrow(/setup-token/);
	await expect(gateway.request({ ...cliTarget("claude-code"), privacy: "local-only" }, "/v1/chat/completions", body, signal)).rejects.toThrow(
		/Local-only/,
	);
	await expect(readFile(record())).rejects.toThrow();
});

test("a Codex review goes through the ordinary reviewer and reports Codex failures", async () => {
	const events = (lines: unknown[]) => `process.stdout.write(${JSON.stringify(lines.map((line) => JSON.stringify(line)).join("\n"))});`;
	vi.stubEnv(
		"HUNKYARD_CODEX_BIN",
		await fakeCli(
			"codex",
			events([
				{ type: "thread.started", thread_id: "fixture" },
				{
					type: "item.completed",
					item: { id: "item_0", type: "agent_message", text: '{"findings":[]}' },
				},
				{ type: "turn.completed", usage: { input_tokens: 40, output_tokens: 2 } },
			]),
		),
	);
	const usage: [number | undefined, number | undefined][] = [];
	expect(
		await createCorrectnessReviewer().review({
			snapshot: fixtureSnapshot("diff --git a/example.ts b/example.ts\n--- a/example.ts\n+++ b/example.ts\n@@ -1 +1 @@\n-a\n+b\n"),
			instructions: [],
			exclusions: [],
			target: cliTarget("codex"),
			signal: new AbortController().signal,
			onUsage: (input, output) => usage.push([input, output]),
		}),
	).toEqual([]);
	const run = await readRecord();
	expect(run.argv).toEqual(expect.arrayContaining(["exec", "--json", "--ephemeral", "--sandbox", "read-only", "-m", "fixture-model"]));
	expect(run.argv[run.argv.indexOf("-C") + 1]).toBe(run.cwd);
	expect(run.stdin).toMatch(/Frozen [a-z-]+ diff:[\s\S]*example\.ts[\s\S]*Role: You are the read-only Correctness reviewer/);
	expect(run.env.OPENAI_API_KEY).toBeUndefined();
	expect(usage).toEqual([[40, 2]]);

	vi.stubEnv(
		"HUNKYARD_CODEX_BIN",
		await fakeCli("codex-failing", `${events([{ type: "turn.failed", error: { message: "usage limit reached" } }])} process.exitCode = 1;`),
	);
	await expect(
		createModelGateway().request(
			cliTarget("codex"),
			"/v1/chat/completions",
			{ messages: [{ role: "user", content: "Frozen diff" }] },
			new AbortController().signal,
		),
	).rejects.toThrow(/usage limit reached/);
});

test("inspecting a CLI reports its login and destination without sending a prompt", async () => {
	vi.stubEnv(
		"HUNKYARD_CODEX_BIN",
		await fakeCli("codex", `process.stdout.write(process.argv[2] === '--version' ? 'codex-cli 9.9.9\\n' : 'Logged in using an API key\\n');`),
	);
	expect(await inspectAgentCli(cliTarget("codex"), undefined)).toMatchObject({
		version: "codex-cli 9.9.9",
		login: { ready: true, origin: "https://api.openai.com" },
	});
	expect((await readRecord()).stdin).toBe("");
	vi.stubEnv("HUNKYARD_CODEX_BIN", await fakeCli("codex-out", "process.exitCode = 1;"));
	expect((await inspectAgentCli(cliTarget("codex"), undefined)).login.ready).toBe(false);
});

test("Codex lists its bundled models until its destination has consent, then the live catalogue", async () => {
	const catalog = (slugs: string[]) =>
		JSON.stringify({
			models: [
				...slugs.map((slug, index) => ({
					slug,
					visibility: "list",
					priority: slugs.length - index,
				})),
				{ slug: "hidden-model", visibility: "hide", priority: 0 },
			],
		});
	vi.stubEnv(
		"HUNKYARD_CODEX_BIN",
		await fakeCli(
			"codex",
			`process.stdout.write(process.argv.includes('--bundled') ? ${JSON.stringify(catalog(["bundled-b", "bundled-a"]))} : ${JSON.stringify(catalog(["live-b", "live-a"]))});`,
		),
	);
	const target = cliTarget("codex");
	expect(await listModels({ ...target, cloudConsent: false }, "codex", target.endpoint)).toEqual(["bundled-a", "bundled-b"]);
	expect(await listModels(target, "codex", target.endpoint)).toEqual(["live-a", "live-b"]);
	vi.stubEnv("HUNKYARD_CLAUDE_CODE_BIN", await fakeCli("claude", ""));
	expect(await listModels(target, "claude-code", providerDefaults["claude-code"].endpoint)).toEqual(["sonnet", "opus", "haiku"]);
});

test("cancelling a CLI request kills it and removes its run folder", async () => {
	vi.stubEnv("HUNKYARD_CODEX_BIN", await fakeCli("codex", "setTimeout(() => {}, 30_000);"));
	const before = await runFolders();
	const controller = new AbortController();
	const started = Date.now();
	setTimeout(() => controller.abort(), 300);
	await expect(
		createModelGateway().request(
			cliTarget("codex"),
			"/v1/chat/completions",
			{ messages: [{ role: "user", content: "Frozen diff" }] },
			controller.signal,
		),
	).rejects.toThrow(/cancelled/);
	expect(Date.now() - started).toBeLessThan(5000);
	expect(await runFolders()).toEqual(before);
});

test("repository consent for Claude Code grants only the Anthropic origin and revokes cleanly", async () => {
	const directory = await mkdtemp(join(tmpdir(), "hunkyard-cli-config-"));
	const root = await mkdtemp(join(tmpdir(), "hunkyard-cli-repo-"));
	vi.stubEnv("HUNKYARD_USER_CONFIG", join(directory, "config.json"));
	try {
		const granted = await updateConfig(root, {
			model: {
				provider: "claude-code",
				endpoint: providerDefaults["claude-code"].endpoint,
				model: "sonnet",
				privacy: "cloud-allowed",
			},
			allowCloud: true,
		});
		expect(granted.approvedHostedOrigins).toEqual(["https://api.anthropic.com"]);
		expect(granted.cloudConsent).toBe(true);
		expect(() => validateTarget(granted)).not.toThrow();
		const revoked = await updateConfig(root, { allowCloud: false });
		expect(revoked.cloudConsent).toBe(false);
		expect(() => validateTarget(revoked)).toThrow(/consent/);
	} finally {
		await rm(directory, { recursive: true, force: true });
		await rm(root, { recursive: true, force: true });
	}
});

test("Claude Code receives localhost MCP config for read-only snapshot tools while keeping built-in tools disabled", async () => {
	vi.stubEnv(
		"HUNKYARD_CLAUDE_CODE_BIN",
		await fakeCli(
			"claude",
			`const configFlag = process.argv.indexOf('--mcp-config');
const config = JSON.parse(fs.readFileSync(process.argv[configFlag + 1], 'utf8'));
const server = config.mcpServers.hunkyard;
fetch(server.url, {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...server.headers },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_dir', arguments: {} } }),
}).then((r) => r.json()).then(() => {
  process.stdout.write(JSON.stringify({ type: 'result', is_error: false, result: '{"findings":[]}', usage: { input_tokens: 10, output_tokens: 2 } }));
});`,
		),
	);
	const recorded: string[] = [];
	const gateway = createModelGateway({ resolveSecret: async () => "stored-token" });
	await gateway.request(
		cliTarget("claude-code"),
		"/v1/chat/completions",
		{ messages: [{ role: "user", content: "Frozen diff" }] },
		new AbortController().signal,
		{
			tools: { call: async (name) => `ok:${name}` },
			onToolCall: (record) => recorded.push(record.tool),
		},
	);
	const run = await readRecord();
	expect(run.argv).toEqual(expect.arrayContaining(["--tools", "", "--strict-mcp-config", "--mcp-config", "--allowedTools"]));
	expect(run.argv[run.argv.indexOf("--allowedTools") + 1]).toContain("mcp__hunkyard__read_file");
	expect(recorded).toEqual(["list_dir"]);
});
