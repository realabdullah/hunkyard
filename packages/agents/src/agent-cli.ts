import { spawn } from "node:child_process";
import { constants, type Stats } from "node:fs";
import { access, lstat, mkdir, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import {
	AgentCliChatBodySchema,
	ClaudeCliResultSchema,
	CodexCliEventSchema,
	CodexCliModelCatalogSchema,
	type ModelTarget,
	type Provider,
	type SnapshotToolExecutor,
	type ToolCallRecord,
} from "@hunkyard/domain";
import { type SnapshotMcpServer, startSnapshotMcpServer } from "./snapshot-mcp";
import { snapshotToolDefinitions } from "./snapshot-tool-defs";

export type CliMcpOptions = {
	tools: SnapshotToolExecutor;
	maxCalls?: number | undefined;
	onToolCall?: ((record: ToolCallRecord) => void) | undefined;
};
type McpContext = { server: SnapshotMcpServer; configPath: string };

type Message = { role: string; content: string };
type RunDirectory = { root: string; cwd: string; home: string; temp: string };
type CliReply = { text: string; inputTokens?: number; outputTokens?: number };
type Run = (args: string[]) => Promise<{ code: number | null; stdout: string; stderr: string }>;
type Login = { ready: boolean; detail: string; origin?: string };
export type AgentCliStatus = { executable: string; version: string; login: Login };
type Adapter = {
	label: string;
	binary: string;
	binaryOverride: string;
	args: (target: ModelTarget, system: string, run: RunDirectory, mcp?: McpContext) => string[];
	input: (system: string, conversation: string) => string;
	env: (run: RunDirectory, token: string | undefined, mcp?: McpContext) => Record<string, string>;
	parse: (stdout: string) => CliReply;
	login: (token: string | undefined, run: Run) => Promise<Login>;
	models: (run: Run, live: boolean) => Promise<string[]>;
};
const missingToken = "Claude Code needs a token: run `claude setup-token`, then store it with `hunkyard config --provider claude-code --store-key`.";

const outputLimit = 2 * 1024 * 1024;
const errorLimit = 16 * 1024;
const runPrefix = "hunkyard-cli-";
const staleAfterMs = 60 * 60 * 1000;
const passthroughEnv = [
	"PATH",
	"USER",
	"LOGNAME",
	"LANG",
	"LC_ALL",
	"LC_CTYPE",
	"HTTPS_PROXY",
	"HTTP_PROXY",
	"NO_PROXY",
	"https_proxy",
	"http_proxy",
	"no_proxy",
	"SSL_CERT_FILE",
	"SSL_CERT_DIR",
	"NODE_EXTRA_CA_CERTS",
];

const parseJson = (text: string, label: string): unknown => {
	try {
		return JSON.parse(text);
	} catch {
		throw new Error(`${label} returned output Hunkyard could not read.`);
	}
};

const parseClaude = (stdout: string): CliReply => {
	const result = ClaudeCliResultSchema.parse(parseJson(stdout.trim(), "Claude Code"));
	if (result.is_error) throw new Error(`Claude Code: ${result.result.slice(0, 300)}`);
	const { usage } = result;
	if (!usage) return { text: result.result };
	return {
		text: result.result,
		inputTokens: usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
		outputTokens: usage.output_tokens,
	};
};

const applyCodexEvent = (reply: CliReply | undefined, event: ReturnType<typeof CodexCliEventSchema.parse>): CliReply | undefined => {
	if (event.type === "item.completed") return { ...reply, text: event.item.text };
	if (event.type === "turn.failed") throw new Error(`Codex: ${event.error.message}`);
	if (event.type === "error") throw new Error(`Codex: ${event.message}`);
	if (!reply) return reply;
	return { ...reply, inputTokens: event.usage.input_tokens, outputTokens: event.usage.output_tokens };
};

const parseCodex = (stdout: string): CliReply => {
	let reply: CliReply | undefined;
	for (const line of stdout.split("\n")) {
		if (!line.trim()) continue;
		const event = CodexCliEventSchema.safeParse(parseJson(line, "Codex"));
		if (event.success) reply = applyCodexEvent(reply, event.data);
	}
	if (!reply) throw new Error("Codex finished without an answer.");
	return reply;
};

const claudeAllowedMcpTools = snapshotToolDefinitions.map((tool) => `mcp__hunkyard__${tool.name}`).join(",");

const adapters: Partial<Record<Provider, Adapter>> = {
	"claude-code": {
		label: "Claude Code",
		binary: "claude",
		binaryOverride: "HUNKYARD_CLAUDE_CODE_BIN",
		args: (target, system, _run, mcp) => [
			"-p",
			"--output-format",
			"json",
			"--tools",
			"",
			"--no-session-persistence",
			"--setting-sources",
			"",
			"--strict-mcp-config",
			...(mcp ? ["--mcp-config", mcp.configPath, "--allowedTools", claudeAllowedMcpTools] : []),
			"--disable-slash-commands",
			"--system-prompt",
			system,
			"--model",
			target.model,
		],
		input: (_system, conversation) => conversation,
		// A throwaway home and config folder keep every file Claude Code writes inside the run folder.
		env: (run, token) => {
			return {
				HOME: run.home,
				CLAUDE_CONFIG_DIR: join(run.home, ".claude"),
				CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
				...(token ? { CLAUDE_CODE_OAUTH_TOKEN: token } : {}),
			};
		},
		parse: parseClaude,
		login: async (token) =>
			token ? { ready: true, detail: "Token available.", origin: "https://api.anthropic.com" } : { ready: false, detail: missingToken },
		// Claude Code has no model listing; these aliases always select the latest of each model.
		models: async () => ["sonnet", "opus", "haiku"],
	},
	codex: {
		label: "Codex",
		binary: "codex",
		binaryOverride: "HUNKYARD_CODEX_BIN",
		args: (target, _system, run, mcp) => [
			"exec",
			"--json",
			"--sandbox",
			"read-only",
			"--ephemeral",
			"--ignore-user-config",
			"--ignore-rules",
			"--skip-git-repo-check",
			...(mcp ? ["-c", `mcp_servers.hunkyard.url=${mcp.server.url}`, "-c", "mcp_servers.hunkyard.bearer_token_env_var=HUNKYARD_MCP_TOKEN"] : []),
			"-C",
			run.cwd,
			...(target.model ? ["-m", target.model] : []),
			"-",
		],
		input: (system, conversation) => `${system}\n\n${conversation}`,
		// Codex keeps its login in the user's Codex home, so that home is passed through unchanged.
		env: (_run, _token, mcp) => {
			const home = process.env.HOME;
			if (!home) throw new Error("Codex needs HOME to find its login.");
			return {
				HOME: home,
				...(process.env.CODEX_HOME ? { CODEX_HOME: process.env.CODEX_HOME } : {}),
				...(mcp ? { HUNKYARD_MCP_TOKEN: mcp.server.token } : {}),
			};
		},
		parse: parseCodex,
		login: async (_token, run) => {
			const { code, stdout, stderr } = await run(["login", "status"]);
			const status = `${stdout}${stderr}`.trim().split("\n")[0] ?? "";
			if (code !== 0) return { ready: false, detail: "Not logged in: run `codex login`." };
			if (/chatgpt/i.test(status)) return { ready: true, detail: status, origin: "https://chatgpt.com" };
			if (/api key/i.test(status)) return { ready: true, detail: status, origin: "https://api.openai.com" };
			return { ready: true, detail: status };
		},
		models: async (run, live) => {
			const { code, stdout } = await run(["debug", "models", ...(live ? [] : ["--bundled"])]);
			if (code !== 0) throw new Error("Codex could not list its models.");
			return CodexCliModelCatalogSchema.parse(parseJson(stdout, "Codex"))
				.models.filter((model) => model.visibility === "list")
				.sort((a, b) => a.priority - b.priority)
				.map((model) => model.slug);
		},
	},
};

const adapterFor = (target: ModelTarget) => {
	const adapter = adapters[target.provider];
	if (!adapter) throw new Error("This provider has no coding-agent CLI.");
	return adapter;
};

const resolveExecutable = async (adapter: Adapter) => {
	const override = process.env[adapter.binaryOverride];
	if (override !== undefined && !isAbsolute(override)) throw new Error(`${adapter.binaryOverride} must be an absolute path.`);
	const candidates = override
		? [override]
		: (process.env.PATH ?? "")
				.split(delimiter)
				.filter(isAbsolute)
				.map((directory) => join(directory, adapter.binary));
	for (const candidate of candidates) {
		try {
			const path = await realpath(candidate);
			await access(path, constants.X_OK);
			return path;
		} catch {}
	}
	throw new Error(`${adapter.label} CLI (\`${adapter.binary}\`) was not found on PATH.`);
};

const isStaleRunFolder = (stat: Stats, uid: number | undefined) =>
	stat.isDirectory() && !stat.isSymbolicLink() && (uid === undefined || stat.uid === uid) && Date.now() - stat.mtimeMs > staleAfterMs;

/** Removes run folders a crashed process left behind; only this user's, never through a link. */
const sweepStaleRuns = async () => {
	const base = tmpdir();
	const uid = process.getuid?.();
	for (const name of await readdir(base).catch(() => [])) {
		if (!name.startsWith(runPrefix)) continue;
		const path = join(base, name);
		const stat = await lstat(path).catch(() => undefined);
		if (stat && isStaleRunFolder(stat, uid)) await rm(path, { recursive: true, force: true });
	}
};

const withRunDirectory = async <T>(operation: (run: RunDirectory) => Promise<T>) => {
	await sweepStaleRuns();
	const root = await realpath(await mkdtemp(join(tmpdir(), runPrefix)));
	const run = {
		root,
		cwd: join(root, "cwd"),
		home: join(root, "home"),
		temp: join(root, "tmp"),
	};
	try {
		for (const path of [run.cwd, run.home, run.temp]) await mkdir(path, { mode: 0o700 });
		return await operation(run);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
};

const execute = (executable: string, args: string[], input: string, env: Record<string, string>, cwd: string, signal: AbortSignal) =>
	new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
		signal.throwIfAborted();
		const child = spawn(executable, args, { cwd, env, shell: false, stdio: "pipe" });
		let stdout = "";
		let stderr = "";
		let failure: Error | undefined;
		const stop = (error: Error) => {
			failure ??= error;
			child.kill("SIGKILL");
		};
		const abort = () => stop(new Error("Model request cancelled or timed out."));
		signal.addEventListener("abort", abort, { once: true });
		child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
			stdout += chunk;
			if (Buffer.byteLength(stdout) > outputLimit) stop(new Error("Model response exceeds 2 MiB."));
		});
		child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
			if (stderr.length < errorLimit) stderr += chunk.slice(0, errorLimit - stderr.length);
		});
		child.stdin.on("error", () => {});
		child.on("error", (error) => stop(error));
		child.on("close", (code) => {
			signal.removeEventListener("abort", abort);
			if (failure) reject(failure);
			else resolve({ code, stdout, stderr });
		});
		child.stdin.end(input);
	});

const unfence = (text: string) => /^\s*```(?:json)?\s*\n([\s\S]*?)\n```\s*$/.exec(text)?.[1] ?? text;

const conversationText = (messages: Message[]) =>
	messages.length === 1 ? (messages[0]?.content ?? "") : messages.map((message) => `## ${message.role}\n${message.content}`).join("\n\n");

/** Claude Code's token comes from Hunkyard's environment or the stored provider secret. */
export const agentCliToken = async (target: ModelTarget, resolveSecret?: (target: ModelTarget) => Promise<string | undefined>) =>
	target.provider === "claude-code" ? (process.env.CLAUDE_CODE_OAUTH_TOKEN ?? (await resolveSecret?.(target))) : undefined;

const childEnv = (adapter: Adapter, run: RunDirectory, token: string | undefined, mcp?: McpContext) => {
	return {
		...Object.fromEntries(
			passthroughEnv.flatMap((key) => {
				const value = process.env[key];
				return value === undefined ? [] : [[key, value]];
			}),
		),
		TERM: "dumb",
		TMPDIR: run.temp,
		...adapter.env(run, token, mcp),
	};
};

const prepareMcp = async (run: RunDirectory, options: CliMcpOptions | undefined): Promise<McpContext | undefined> => {
	if (!options) return undefined;
	const server = await startSnapshotMcpServer(options.tools, { maxCalls: options.maxCalls, onToolCall: options.onToolCall });
	const configPath = join(run.root, "mcp-config.json");
	const config = { mcpServers: { hunkyard: { type: "http", url: server.url, headers: { Authorization: `Bearer ${server.token}` } } } };
	await writeFile(configPath, JSON.stringify(config), { mode: 0o600 });
	return { server, configPath };
};

/** Answers one chat request through the user's coding-agent CLI, optionally with Hunkyard's read-only snapshot MCP server. */
export const runAgentCli = async (target: ModelTarget, body: unknown, signal: AbortSignal, token: string | undefined, mcpOptions?: CliMcpOptions) => {
	const adapter = adapterFor(target);
	if (target.provider === "claude-code" && !token) throw new Error(missingToken);
	const executable = await resolveExecutable(adapter);
	const { messages } = AgentCliChatBodySchema.parse(body);
	const system = messages
		.filter((message) => message.role === "system")
		.map((message) => message.content)
		.join("\n\n");
	const conversation = conversationText(messages.filter((message) => message.role !== "system"));
	return withRunDirectory(async (run) => {
		const mcp = await prepareMcp(run, mcpOptions);
		try {
			const result = await execute(
				executable,
				adapter.args(target, system, run, mcp),
				adapter.input(system, conversation),
				childEnv(adapter, run, token, mcp),
				run.cwd,
				signal,
			);
			const exited = () =>
				new Error(
					`${adapter.label} exited with code ${result.code ?? "unknown"}: ${result.stderr.trim().split("\n")[0]?.slice(0, 300) || "no details"}`,
				);
			if (result.code !== 0 && !result.stdout.trim()) throw exited();
			const reply = adapter.parse(result.stdout);
			if (result.code !== 0) throw exited();
			return {
				choices: [{ message: { role: "assistant", content: unfence(reply.text) }, finish_reason: "stop" }],
				usage: { prompt_tokens: reply.inputTokens, completion_tokens: reply.outputTokens },
			};
		} finally {
			await mcp?.server.close();
		}
	});
};

/** Reports the installed CLI, its version and whether Hunkyard can use its login. Sends no prompt. */
export const inspectAgentCli = async (
	target: ModelTarget,
	token: string | undefined,
	signal: AbortSignal = AbortSignal.timeout(10_000),
): Promise<AgentCliStatus> => {
	const adapter = adapterFor(target);
	const executable = await resolveExecutable(adapter);
	return withRunDirectory(async (run) => {
		const exec: Run = (args) => execute(executable, args, "", childEnv(adapter, run, token), run.cwd, signal);
		const version = (await exec(["--version"])).stdout.trim().split("\n")[0] ?? "";
		return { executable, version, login: await adapter.login(token, exec) };
	});
};

/**
 * Lists the models a CLI offers. `live` asks the vendor for the account's current catalogue and
 * is only set once the destination has consent; otherwise the list shipped with the CLI is used.
 */
export const listAgentCliModels = async (target: ModelTarget, live: boolean, signal: AbortSignal = AbortSignal.timeout(15_000)) => {
	const adapter = adapterFor(target);
	const executable = await resolveExecutable(adapter);
	return withRunDirectory(async (run) =>
		adapter.models((args) => execute(executable, args, "", childEnv(adapter, run, undefined), run.cwd, signal), live),
	);
};
