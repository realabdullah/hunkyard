import { execFile } from "node:child_process";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { updateConfig } from "@hunkyard/context";
import { createGitFixture } from "@hunkyard/testing";
import { describe, expect, it } from "vitest";
import { assertKnownOptions, readArgs } from "../args";
import { doctorCommand } from "./doctor";

const exec = promisify(execFile);
const cliEntry = resolve("apps/cli/src/index.ts");

const runCli = async (args: string[], configFile: string, extraEnv?: Record<string, string | undefined>) => {
	const env: NodeJS.ProcessEnv = { ...process.env, HUNKYARD_USER_CONFIG: configFile, NO_COLOR: "1" };
	for (const [key, value] of Object.entries(extraEnv ?? {})) {
		if (value === undefined) delete env[key];
		else env[key] = value;
	}
	try {
		const result = await exec(process.execPath, ["--import", "tsx", cliEntry, ...args], { env });
		return { code: 0, stdout: result.stdout, stderr: result.stderr };
	} catch (error) {
		const failed = error as { code?: number; stdout?: string; stderr?: string };
		return { code: failed.code ?? 1, stdout: failed.stdout ?? "", stderr: failed.stderr ?? "" };
	}
};

const findingsForPrompt = (combined: string) => {
	if (combined.includes("src/email.ts")) {
		return [
			{
				file: "src/email.ts",
				line: 2,
				side: "new",
				severity: "high",
				title: "Null user dereference",
				explanation: "user may be null.",
				evidence: "user.email.trim().toLowerCase()",
				recommendation: "Guard null user.",
				confidence: "high",
			},
		];
	}
	if (combined.includes("src/users.ts")) {
		return [
			{
				file: "src/users.ts",
				line: 2,
				side: "new",
				severity: "critical",
				title: "SQL injection",
				explanation: "Untrusted id interpolated in query.",
				evidence: 'db.query("SELECT id, role FROM users WHERE id = \'" + id',
				recommendation: "Use parameters.",
				confidence: "high",
			},
		];
	}
	if (combined.includes("src/totals.ts")) {
		return [
			{
				file: "src/totals.ts",
				line: 3,
				side: "new",
				severity: "high",
				title: "Off-by-one loop",
				explanation: "Reads past amounts.length.",
				evidence: "index <= amounts.length",
				recommendation: "Use < amounts.length.",
				confidence: "high",
			},
		];
	}
	return [];
};

const handleOllamaRequest = async (request: IncomingMessage, response: ServerResponse) => {
	let raw = "";
	for await (const chunk of request) raw += String(chunk);
	response.setHeader("content-type", "application/json");
	if (request.url === "/api/tags") {
		response.end(JSON.stringify({ models: [{ name: "coder-pass" }, { name: "bad-json" }] }));
		return;
	}
	const body = JSON.parse(raw) as { model?: string; tools?: unknown[]; messages?: { content: string }[] };
	const model = body.model ?? "";
	const combined = (body.messages ?? []).map((entry) => entry.content).join("\n");
	if (model === "bad-json") {
		response.end(JSON.stringify({ message: { content: "plain text failure" }, eval_count: 5 }));
		return;
	}
	if (combined.includes("hunkyard_probe")) {
		response.end(JSON.stringify({ message: { content: '{"hunkyard_probe":"ok"}' }, eval_count: 8 }));
		return;
	}
	if (body.tools?.length) {
		response.end(
			JSON.stringify({
				message: { content: "", tool_calls: [{ function: { name: "read_file", arguments: { path: "probe.ts" } } }] },
				eval_count: 10,
			}),
		);
		return;
	}
	response.end(JSON.stringify({ message: { content: JSON.stringify({ findings: findingsForPrompt(combined) }) }, eval_count: 50 }));
};

describe("hunkyard doctor --bench", () => {
	it("validates --bench flag combinations before opening runtime", async () => {
		const fixture = await createGitFixture();
		try {
			await expect(doctorCommand.parse(readArgs(["doctor", "--all-models", "--repo", fixture.root]))).rejects.toThrow(/require --bench/);
			await expect(doctorCommand.parse(readArgs(["doctor", "--models", "a", "--repo", fixture.root]))).rejects.toThrow(/require --bench/);
			await expect(doctorCommand.parse(readArgs(["doctor", "--allow-paid", "--repo", fixture.root]))).rejects.toThrow(/require --bench/);
			await expect(doctorCommand.parse(readArgs(["doctor", "--bench", "--no-probe", "--repo", fixture.root]))).rejects.toThrow(/not both/);
			await expect(doctorCommand.parse(readArgs(["doctor", "--bench", "--all-models", "--models", "a", "--repo", fixture.root]))).rejects.toThrow(
				/not both/,
			);
			await expect(doctorCommand.parse(readArgs(["doctor", "--bench", "--models", " , ", "--repo", fixture.root]))).rejects.toThrow(/at least one/);
			expect(() => assertKnownOptions(readArgs(["doctor", "--bench", "--models"]))).toThrow(/Missing value for --models/);
		} finally {
			await fixture.dispose();
		}
	});

	it("benchmarks configured, --all-models, --models, and refuses hosted providers unless --allow-paid is passed", async () => {
		const fixture = await createGitFixture();
		const configDir = await mkdtemp(join(tmpdir(), "hunkyard-doctor-cli-"));
		const configFile = join(configDir, "config.json");
		const previous = process.env.HUNKYARD_USER_CONFIG;
		process.env.HUNKYARD_USER_CONFIG = configFile;

		const server = createServer((req, res) => {
			void handleOllamaRequest(req, res);
		});
		await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));

		try {
			const repoRoot = await realpath(fixture.root);
			const address = server.address();
			if (!address || typeof address === "string") throw new Error("Missing loopback address.");
			await updateConfig(repoRoot, {
				model: {
					provider: "ollama",
					endpoint: `http://127.0.0.1:${address.port}`,
					model: "coder-pass",
					privacy: "local-only",
					timeoutMs: 10_000,
				},
			});

			const noProbe = await runCli(["doctor", "--no-probe", "--repo", repoRoot], configFile);
			expect(noProbe.code).toBe(0);
			expect(JSON.parse(noProbe.stdout)).toMatchObject({ ok: true });

			const tableRun = await runCli(["doctor", "--bench", "--repo", repoRoot], configFile);
			expect(tableRun.code).toBe(0);
			expect(tableRun.stdout).toContain("Doctor bench");
			expect(tableRun.stdout).toContain("coder-pass");
			expect(tableRun.stdout).toContain("PASS");

			const allJson = await runCli(["doctor", "--bench", "--all-models", "--json", "--repo", repoRoot], configFile);
			expect(allJson.code).toBe(0);
			const parsedAll = JSON.parse(allJson.stdout) as {
				ok: boolean;
				bench: { ok: boolean; models: { model: string; verdict: string; bugsFound: number; cleanFalsePositives: number }[] };
			};
			expect(parsedAll.ok).toBe(true);
			expect(parsedAll.bench.models.map((entry) => [entry.model, entry.verdict, entry.bugsFound, entry.cleanFalsePositives])).toEqual([
				["coder-pass", "pass", 3, 0],
				["bad-json", "fail", 0, 0],
			]);

			const explicitFail = await runCli(["doctor", "--bench", "--models", "coder-pass,bad-json", "--json", "--repo", repoRoot], configFile);
			expect(explicitFail.code).toBe(1);
			expect(JSON.parse(explicitFail.stdout)).toMatchObject({ ok: false });

			await updateConfig(repoRoot, {
				model: {
					provider: "openai",
					endpoint: "https://api.openai.com",
					model: "gpt-4.1-mini",
					privacy: "cloud-allowed",
				},
				allowCloud: true,
			});

			const hostedRefused = await runCli(["doctor", "--bench", "--repo", repoRoot], configFile);
			expect(hostedRefused.code).toBe(1);
			expect(hostedRefused.stderr).toContain("--allow-paid");

			const hostedJsonRefused = await runCli(["doctor", "--bench", "--json", "--repo", repoRoot], configFile);
			expect(hostedJsonRefused.code).toBe(1);
			expect(JSON.parse(hostedJsonRefused.stdout)).toMatchObject({ ok: false });

			const allowPaidWithoutKey = await runCli(["doctor", "--bench", "--allow-paid", "--repo", repoRoot], configFile, {
				OPENAI_API_KEY: undefined,
			});
			expect(allowPaidWithoutKey.code).toBe(1);
			expect(allowPaidWithoutKey.stderr).toContain("OPENAI_API_KEY");
		} finally {
			server.closeAllConnections();
			await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
			if (previous === undefined) delete process.env.HUNKYARD_USER_CONFIG;
			else process.env.HUNKYARD_USER_CONFIG = previous;
			await fixture.dispose();
			await rm(configDir, { recursive: true, force: true });
		}
	}, 25_000);
});
