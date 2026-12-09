import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createGitFixture } from "@hunkyard/testing";
import { expect, test } from "vitest";
import { assertExtensionAccess, assertExternalExecutable, CliError, resolveExecutable, runCli, trustedExecutable } from "./bridge";

test("extension refuses untrusted/virtual workspaces and executables inside the workspace, including symlinks", async () => {
	expect(() => assertExtensionAccess(false, "file")).toThrow(/trusted/);
	expect(() => assertExtensionAccess(true, "vscode-vfs")).toThrow();
	expect(() => trustedExecutable("./bin/hunkyard")).toThrow(/absolute/);
	const fixture = await createGitFixture();
	const directory = await mkdtemp(join(tmpdir(), "hunkyard-vscode-"));
	try {
		expect(() => assertExternalExecutable(fixture.root, join(fixture.root, "..tools", "hunkyard"))).toThrow(/outside/);
		const executable = join(fixture.root, "hunkyard");
		await writeFile(executable, "not executable");
		const alias = join(directory, "alias");
		await symlink(executable, alias);
		await expect(resolveExecutable(fixture.root, alias)).rejects.toThrow(/outside/);
		await expect(resolveExecutable(fixture.root, executable)).rejects.toThrow(/outside/);
	} finally {
		await fixture.dispose();
		await rm(directory, { recursive: true, force: true });
	}
});

test("extension bridge invokes installed ESM CLI through explicit Node without shell interpolation and stops on dispose", async () => {
	const fixture = await createGitFixture();
	const directory = await mkdtemp(join(tmpdir(), "hunkyard-cli-bridge-"));
	try {
		const script = join(directory, "installed cli.mjs");
		await writeFile(script, "console.log(JSON.stringify(process.argv.slice(2)));");
		const args = ["literal; echo should-not-run", "a path with spaces"];
		await expect(runCli(script, fixture.root, args, undefined, process.execPath)).resolves.toEqual([...args, "--repo", fixture.root, "--json"]);
		await writeFile(script, 'setTimeout(() => console.log("{}"), 30000);');
		const controller = new AbortController();
		const request = runCli(script, fixture.root, [], controller.signal, process.execPath);
		controller.abort();
		await expect(request).rejects.toThrow(/cancelled/);
	} finally {
		await fixture.dispose();
		await rm(directory, { recursive: true, force: true });
	}
});

test("extension bridge surfaces CLI stderr and failed-session stdout errors with diagnostic details", async () => {
	const fixture = await createGitFixture();
	const directory = await mkdtemp(join(tmpdir(), "hunkyard-cli-err-"));
	try {
		const script = join(directory, "cli.mjs");
		await writeFile(
			script,
			[
				'console.error("(node:1234) ExperimentalWarning: SQLite is an experimental feature and might change at any time");',
				'console.error("(Use `node --trace-warnings ...` to show where the warning was created)");',
				'console.error("No staged changes to review.");',
				"process.exit(1);",
			].join("\n"),
		);
		const stderrFailure = await runCli(script, fixture.root, ["review", "--staged"], undefined, process.execPath).catch((error: unknown) => error);
		expect(stderrFailure).toBeInstanceOf(CliError);
		expect((stderrFailure as CliError).message).toContain("No staged changes to review.");
		expect((stderrFailure as CliError).message).not.toContain("ExperimentalWarning");
		expect((stderrFailure as CliError).details).toContain("Exit code: 1");
		expect((stderrFailure as CliError).details).toContain("No staged changes to review.");

		await writeFile(
			script,
			[
				'console.error("(node:1234) ExperimentalWarning: SQLite is an experimental feature and might change at any time");',
				'console.log(JSON.stringify({ status: "failed", error: "Ollama request failed: ECONNREFUSED" }));',
				"process.exit(1);",
			].join("\n"),
		);
		const stdoutFailure = await runCli(script, fixture.root, ["review", "--staged"], undefined, process.execPath).catch((error: unknown) => error);
		expect(stdoutFailure).toBeInstanceOf(CliError);
		expect((stdoutFailure as CliError).message).toContain("Ollama request failed: ECONNREFUSED");
		expect((stdoutFailure as CliError).details).toContain("Ollama request failed: ECONNREFUSED");
	} finally {
		await fixture.dispose();
		await rm(directory, { recursive: true, force: true });
	}
});
