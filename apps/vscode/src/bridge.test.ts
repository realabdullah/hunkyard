import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createGitFixture } from "@hunkyard/testing";
import { expect, test } from "vitest";
import { assertExtensionAccess, assertExternalExecutable, resolveExecutable, runCli, trustedExecutable } from "./bridge";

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
		await expect(request).rejects.toThrow(/failed or timed out/);
	} finally {
		await fixture.dispose();
		await rm(directory, { recursive: true, force: true });
	}
});
