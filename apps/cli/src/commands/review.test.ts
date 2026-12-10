import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { updateConfig } from "@hunkyard/context";
import { createGitFixture } from "@hunkyard/testing";
import { describe, expect, it } from "vitest";
import { readArgs } from "../args";
import { rerunCommand, reviewCommand } from "./review";

const exec = promisify(execFile);
const cliEntry = resolve("apps/cli/src/index.ts");

const runCli = (args: string[], configFile: string) =>
	exec(process.execPath, ["--import", "tsx", cliEntry, ...args], {
		env: { ...process.env, HUNKYARD_USER_CONFIG: configFile, NO_COLOR: "1" },
	});

describe("review and rerun --inline / --tui CLI modes", () => {
	it("rejects conflicting display flags on review and rerun", async () => {
		const f = await createGitFixture();
		try {
			await expect(reviewCommand.parse(readArgs(["review", "--staged", "--inline", "--tui", "--repo", f.root]))).rejects.toThrow(/not both/);
			await expect(reviewCommand.parse(readArgs(["review", "--staged", "--json", "--inline", "--repo", f.root]))).rejects.toThrow(/--json/);
			await expect(reviewCommand.parse(readArgs(["review", "--staged", "--walkthrough", "--tui", "--repo", f.root]))).rejects.toThrow(
				/--walkthrough/,
			);
			await expect(
				rerunCommand.parse(readArgs(["rerun", "--session", "00000000-0000-4000-8000-000000000001", "--inline", "--tui", "--repo", f.root])),
			).rejects.toThrow(/not both/);
		} finally {
			await f.dispose();
		}
	});

	it("renders --inline on review and rerun and falls back to --inline for review --tui when non-TTY", async () => {
		const fixture = await createGitFixture();
		const configDir = await mkdtemp(join(tmpdir(), "hunkyard-review-cli-"));
		const configFile = join(configDir, "config.json");
		const previous = process.env.HUNKYARD_USER_CONFIG;
		process.env.HUNKYARD_USER_CONFIG = configFile;

		await writeFile(join(fixture.root, "check.ts"), "export const same = (a: string, b: string) => a == b;\n");
		await fixture.git("add", "check.ts");

		const model = createServer(async (request, response) => {
			for await (const _chunk of request) {
				// drain request body
			}
			response.setHeader("Content-Type", "application/json");
			response.end(
				JSON.stringify({
					message: {
						content: JSON.stringify({
							findings: [
								{
									file: "check.ts",
									line: 1,
									side: "new",
									severity: "high",
									title: "Loose equality",
									explanation: "Uses == instead of ===.",
									evidence: "export const same = (a: string, b: string) => a == b;",
									recommendation: "Use ===.",
								},
							],
						}),
					},
				}),
			);
		});
		await new Promise<void>((resolveListen) => model.listen(0, "127.0.0.1", resolveListen));

		try {
			const address = model.address();
			if (!address || typeof address === "string") throw new Error("Missing loopback model address.");
			await updateConfig(fixture.root, {
				model: {
					provider: "ollama",
					endpoint: `http://127.0.0.1:${address.port}`,
					model: "fixture",
					privacy: "local-only",
					timeoutMs: 10_000,
				},
			});

			const inlineReview = await runCli(["review", "--staged", "--inline", "--repo", fixture.root], configFile);
			expect(inlineReview.stdout).toContain("Hunkyard completed · 1 finding · staged · ollama/fixture");
			expect(inlineReview.stdout).toContain("check.ts (1 finding)");
			expect(inlineReview.stdout).toContain("[HIGH] line 1");
			expect(inlineReview.stdout).toContain("> 1 + export const same = (a: string, b: string) => a == b;");
			expect(inlineReview.stdout).toContain("Fix: Use ===.");
			expect(inlineReview.stderr).not.toContain("\x1b[2K");
			expect(inlineReview.stderr).not.toContain("Reviewing");

			const sessionMatch = inlineReview.stdout.match(/Session: ([0-9a-f-]{36})/);
			expect(sessionMatch).not.toBeNull();
			const sessionId = sessionMatch![1]!;
			const sessionsOut = await runCli(["sessions", "--repo", fixture.root, "--json"], configFile);
			const sessions = JSON.parse(sessionsOut.stdout) as { id: string; revision: number }[];
			const revision = sessions.find((entry) => entry.id === sessionId)?.revision;
			expect(revision).toBeTypeOf("number");

			const inlineRerun = await runCli(
				["rerun", "--session", sessionId, "--revision", String(revision), "--inline", "--repo", fixture.root],
				configFile,
			);
			expect(inlineRerun.stdout).toContain(`Session: ${sessionId}`);
			expect(inlineRerun.stdout).toContain("Loose equality");

			const tuiFallback = await runCli(["review", "--staged", "--tui", "--repo", fixture.root], configFile);
			expect(tuiFallback.stdout).toContain("check.ts (1 finding)");
			expect(tuiFallback.stdout).toContain("Fix: Use ===.");
		} finally {
			model.closeAllConnections();
			await new Promise<void>((resolveClose) => model.close(() => resolveClose()));
			if (previous === undefined) delete process.env.HUNKYARD_USER_CONFIG;
			else process.env.HUNKYARD_USER_CONFIG = previous;
			await fixture.dispose();
			await rm(configDir, { recursive: true, force: true });
		}
	}, 25_000);
});
