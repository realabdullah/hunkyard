import { execFileSync } from "node:child_process";
import { cp, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const rootChangelog = resolve("CHANGELOG.md");
const cliChangelog = resolve("apps/cli/CHANGELOG.md");
const vscodeChangelog = resolve("apps/vscode/CHANGELOG.md");
const cliManifestPath = resolve("apps/cli/package.json");
const vscodeManifestPath = resolve("apps/vscode/package.json");

const pnpm = process.env.npm_execpath;
if (!pnpm) throw new Error("Run through pnpm version-packages.");

const readVersion = async (path: string): Promise<string> => {
	const raw: unknown = JSON.parse(await readFile(path, "utf8"));
	if (typeof raw !== "object" || raw === null || !("version" in raw) || typeof raw.version !== "string") {
		throw new Error(`Missing string version in ${path}`);
	}
	return raw.version;
};

// The copies stay (git-ignored): changesets/action reads the changelog of every bumped package to build the PR body.
await cp(rootChangelog, cliChangelog);
execFileSync(process.execPath, [pnpm, "exec", "changeset", "version"], { stdio: "inherit" });
await cp(cliChangelog, rootChangelog);
await cp(cliChangelog, vscodeChangelog);

const version = await readVersion(cliManifestPath);
const vscodeManifest = JSON.parse(await readFile(vscodeManifestPath, "utf8")) as Record<string, unknown>;
if (vscodeManifest.version !== version) {
	vscodeManifest.version = version;
	await writeFile(vscodeManifestPath, `${JSON.stringify(vscodeManifest, null, "\t")}\n`);
}
console.log(`Synced release version ${version} across @hunkyard/cli, hunkyard-vscode, and CHANGELOG.md.`);
