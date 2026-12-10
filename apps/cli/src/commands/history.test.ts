import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { createReviewService } from "@hunkyard/core";
import { HandoffPayloadSchema, type ModelTarget } from "@hunkyard/domain";
import { captureSnapshot, captureStaged } from "@hunkyard/git";
import { createSqliteSessionStore } from "@hunkyard/storage";
import { createGitFixture } from "@hunkyard/testing";
import { expect, test } from "vitest";

const exec = promisify(execFile);
const cliEntry = resolve("apps/cli/src/index.ts");

const runCli = async (args: string[], configFile: string) =>
	exec(process.execPath, ["--import", "tsx", cliEntry, ...args], {
		env: { ...process.env, HUNKYARD_USER_CONFIG: configFile },
	});

const createExportFixture = async () => {
	const fixture = await createGitFixture();
	const configDir = await mkdtemp(join(tmpdir(), "hunkyard-export-test-"));
	const configFile = join(configDir, "config.json");
	await writeFile(
		join(fixture.root, "auth.ts"),
		"export const token = 'sk-secret1234567890';\nexport const check = (a: string, b: string) => a == b;\n",
	);
	await fixture.git("add", "auth.ts");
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
	let round = 0;
	const service = createReviewService({
		root: fixture.root,
		store: createSqliteSessionStore(fixture.root),
		captureStaged,
		capture: captureSnapshot,
		loadTarget: async () => target,
		resolvePolicy: async () => ({ version: 1, hash: policyHash, instructions: [], sources: [], exclusions: [] }),
		agent: {
			review: async () => {
				round += 1;
				if (round === 1) {
					return [
						{
							file: "auth.ts",
							line: 2,
							side: "new",
							severity: "low",
							title: "Older session finding",
							explanation: "From older session",
							evidence: "export const check = (a: string, b: string) => a == b;",
							recommendation: "Ignore older session",
						},
					];
				}
				return [
					{
						file: "auth.ts",
						line: 1,
						side: "new",
						severity: "critical",
						title: "Secret sk-title1234567890abc",
						explanation: "Hardcoded secret in source",
						evidence: "export const token = 'sk-secret1234567890';",
						recommendation: "Load from env",
					},
					{
						file: "auth.ts",
						line: 2,
						side: "new",
						severity: "high",
						title: "Loose equality",
						explanation: "Uses ==",
						evidence: "export const check = (a: string, b: string) => a == b;",
						recommendation: "Use ===",
					},
					{
						file: "auth.ts",
						line: 2,
						side: "new",
						severity: "low",
						title: "Fixed item",
						explanation: "Already resolved",
						evidence: "export const check = (a: string, b: string) => a == b;",
						recommendation: "Nothing left",
					},
					{
						file: "auth.ts",
						line: 2,
						side: "new",
						severity: "info",
						title: "Dismissed item",
						explanation: "False positive",
						evidence: "export const check = (a: string, b: string) => a == b;",
						recommendation: "Keep as is",
					},
				];
			},
		},
	});

	const older = await service.start();
	await service.execute(older.id);

	// Ensure distinct createdAt timestamp for deterministic `latest` ordering.
	await new Promise((resolveDelay) => setTimeout(resolveDelay, 20));
	const latestStarted = await service.start();
	await service.execute(latestStarted.id);
	const latest = await service.get(latestStarted.id);
	if (!latest || latest.findings.length < 4) throw new Error("Missing seeded findings.");

	const runId = latest.runId ?? latest.id;
	const [acceptedFinding, _openFinding, fixedFinding, dismissedFinding] = latest.findings;
	let state = await service.interaction.read(latest.id);
	state = await service.interaction.transition(latest.id, acceptedFinding!.id, {
		revision: state.revision,
		runId,
		status: "accepted",
	});
	state = await service.interaction.transition(latest.id, fixedFinding!.id, {
		revision: state.revision,
		runId,
		status: "fixed",
	});
	state = await service.interaction.transition(latest.id, dismissedFinding!.id, {
		revision: state.revision,
		runId,
		status: "dismissed",
		reason: "false-positive",
	});
	state = await service.interaction.walkthrough(latest.id, {
		action: "note",
		revision: state.revision,
		snapshotId: latest.snapshot.id,
		path: "auth.ts",
		side: "new",
		line: 2,
		text: "Prefer strict equality here.",
	});

	return {
		...fixture,
		configFile,
		latest,
		dispose: async () => {
			await fixture.dispose();
			await rm(configDir, { recursive: true, force: true });
		},
	};
};

test("export supports --session latest, --format agent-prompt, --status filtering, and keeps --format json backwards compatible", async () => {
	const f = await createExportFixture();
	try {
		const prompt = await runCli(["export", "--repo", f.root, "--session", "latest", "--format", "agent-prompt"], f.configFile);
		expect(prompt.stdout).toContain("## auth.ts");
		expect(prompt.stdout).toContain("Load from env");
		expect(prompt.stdout).toContain("Prefer strict equality here.");
		expect(prompt.stdout).toContain("[REDACTED]");
		expect(prompt.stdout).not.toContain("sk-secret1234567890");
		expect(prompt.stdout).not.toContain("sk-title1234567890abc");
		expect(prompt.stdout).not.toContain("Older session finding");
		expect(prompt.stdout).not.toContain("Loose equality");
		expect(prompt.stdout).not.toContain("Fixed item");
		expect(prompt.stdout).not.toContain("Dismissed item");

		const allPrompt = await runCli(["export", "--repo", f.root, "--session", "latest", "--format", "agent-prompt", "--status", "all"], f.configFile);
		expect(allPrompt.stdout).toContain("Load from env");
		expect(allPrompt.stdout).toContain("Loose equality");
		expect(allPrompt.stdout).not.toContain("Fixed item");
		expect(allPrompt.stdout).not.toContain("Dismissed item");

		const jsonPrompt = await runCli(["export", "--repo", f.root, "--session", "latest", "--format", "agent-prompt", "--json"], f.configFile);
		const parsed = HandoffPayloadSchema.parse(JSON.parse(jsonPrompt.stdout));
		expect(parsed.sessionId).toBe(f.latest.id);
		expect(parsed.findings).toHaveLength(1);
		expect(parsed.notes).toHaveLength(1);

		const legacy = await runCli(["export", "--repo", f.root, "--session", "latest"], f.configFile);
		const legacyJson = JSON.parse(legacy.stdout) as { version: number; redacted: boolean; sessionId: string };
		expect(legacyJson.version).toBe(1);
		expect(legacyJson.redacted).toBe(true);
		expect(legacyJson.sessionId).toBe(f.latest.id);

		await expect(runCli(["export", "--repo", f.root, "--session", "latest", "--status", "accepted"], f.configFile)).rejects.toThrow();
		await expect(
			runCli(["export", "--repo", f.root, "--session", "latest", "--format", "agent-prompt", "--include-source"], f.configFile),
		).rejects.toThrow();
	} finally {
		await f.dispose();
	}
}, 20_000);
