import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { createReviewService } from "@hunkyard/core";
import type { ModelTarget } from "@hunkyard/domain";
import { captureSnapshot, captureStaged, ensureLocalExcludes } from "@hunkyard/git";
import { createRuntime } from "@hunkyard/server/runtime";
import { createSqliteSessionStore } from "@hunkyard/storage";
import { createGitFixture } from "@hunkyard/testing";
import { describe, expect, it } from "vitest";

const exec = promisify(execFile);
const cliEntry = resolve("apps/cli/src/index.ts");

const runCli = (args: string[], configFile: string) =>
	exec(process.execPath, ["--import", "tsx", cliEntry, ...args], {
		env: { ...process.env, HUNKYARD_USER_CONFIG: configFile, NO_COLOR: "1" },
	});

const createTriageFixture = async () => {
	const fixture = await createGitFixture();
	await ensureLocalExcludes(fixture.root);
	const configDir = await mkdtemp(join(tmpdir(), "hunkyard-triage-test-"));
	const configFile = join(configDir, "config.json");
	await writeFile(join(fixture.root, "app.ts"), "export const sum = (a: number, b: number) => a + b;\n");
	await fixture.git("add", "app.ts");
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
		agent: {
			review: async () => [
				{
					file: "app.ts",
					line: 1,
					side: "new",
					severity: "high",
					title: "Missing overflow guard",
					explanation: "Large numbers can overflow.",
					evidence: "export const sum = (a: number, b: number) => a + b;",
					recommendation: "Validate numeric bounds.",
				},
			],
		},
	});
	const started = await service.start();
	await service.execute(started.id);
	const session = await service.get(started.id);
	if (!session?.findings.length) throw new Error("Missing seeded finding.");
	const runId = session.runId ?? session.id;
	const state = await service.interaction.read(session.id);
	await service.interaction.transition(session.id, session.findings[0]!.id, {
		revision: state.revision,
		runId,
		status: "accepted",
	});

	return {
		...fixture,
		configFile,
		session,
		dispose: async () => {
			await fixture.dispose();
			await rm(configDir, { recursive: true, force: true });
		},
	};
};

describe("hunkyard triage CLI command", () => {
	it("falls back to --inline when non-TTY, works read-only alongside a writer runtime, and rejects invalid flags", async () => {
		const f = await createTriageFixture();
		try {
			const writer = await createRuntime(f.root, { writer: true });
			let latestRun: Awaited<ReturnType<typeof runCli>>;
			let explicitRun: Awaited<ReturnType<typeof runCli>>;
			try {
				latestRun = await runCli(["triage", "--repo", f.root], f.configFile);
				explicitRun = await runCli(["triage", "--repo", f.root, "--session", f.session.id, "--inline"], f.configFile);
			} finally {
				await writer.close();
			}

			expect(latestRun.stdout).toContain(`Session: ${f.session.id}`);
			expect(latestRun.stdout).toContain("app.ts (1 finding)");
			expect(latestRun.stdout).toContain("[HIGH] line 1 [accepted]");
			expect(latestRun.stdout).toContain("> 1 + export const sum = (a: number, b: number) => a + b;");
			expect(latestRun.stdout).toContain("Fix: Validate numeric bounds.");
			expect(explicitRun.stdout).toContain("Missing overflow guard");

			await expect(runCli(["triage", "--repo", f.root, "--json"], f.configFile)).rejects.toThrow();
			await expect(runCli(["triage", "--repo", f.root, "--inline", "--tui"], f.configFile)).rejects.toThrow();
			await expect(runCli(["triage", "--repo", f.root, "--session", "00000000-0000-4000-8000-000000000999"], f.configFile)).rejects.toThrow();
		} finally {
			await f.dispose();
		}
	}, 20_000);
});
