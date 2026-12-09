import { constants } from "node:fs";
import { access, readFile, realpath } from "node:fs/promises";
import { delimiter, dirname, extname, isAbsolute, join } from "node:path";

export type CliLaunch = { path: string; command: string; leadingArgs: string[] };
type CliBinary = { label: string; binary: string; binaryOverride: string };

const onWindows = process.platform === "win32";
const scriptExtensions = [".js", ".cjs", ".mjs"];
const batchExtensions = [".cmd", ".bat"];

// npm and pnpm shims name their script as "%dp0%\…" or "%~dp0\…"; cmd.exe can't carry multi-line arguments, so the script runs on Node directly.
const shimScript = async (shim: string) => {
	const text = await readFile(shim, "utf8");
	for (const [, relative] of text.matchAll(/"%~?dp0%?\\([^"]+)"/g))
		if (relative && scriptExtensions.includes(extname(relative).toLowerCase())) return join(dirname(shim), relative);
	return undefined;
};

const launchFor = async (path: string, override: string): Promise<CliLaunch> => {
	const extension = extname(path).toLowerCase();
	if (!onWindows) return { path, command: path, leadingArgs: [] };
	if (scriptExtensions.includes(extension)) return { path, command: process.execPath, leadingArgs: [path] };
	if (!batchExtensions.includes(extension)) return { path, command: path, leadingArgs: [] };
	const script = await shimScript(path);
	if (!script) throw new Error(`${path} is a batch file Hunkyard can't start safely. Set ${override} to the CLI's .exe or .js file.`);
	return { path, command: process.execPath, leadingArgs: [await realpath(script)] };
};

const candidatesFor = ({ binary, binaryOverride }: CliBinary) => {
	const override = process.env[binaryOverride];
	if (override !== undefined && !isAbsolute(override)) throw new Error(`${binaryOverride} must be an absolute path.`);
	if (override) return [override];
	const names = onWindows ? [".exe", ".cmd"].map((extension) => `${binary}${extension}`) : [binary];
	return (process.env.PATH ?? "")
		.split(delimiter)
		.filter(isAbsolute)
		.flatMap((directory) => names.map((name) => join(directory, name)));
};

/** Finds a coding-agent CLI on PATH, or at its override, and says how to start it without a shell. */
export const resolveCliLaunch = async (cli: CliBinary) => {
	for (const candidate of candidatesFor(cli)) {
		const path = await realpath(candidate).catch(() => undefined);
		if (!path) continue;
		const runnable = await access(path, onWindows ? constants.F_OK : constants.X_OK).then(
			() => true,
			() => false,
		);
		if (runnable) return launchFor(path, cli.binaryOverride);
	}
	throw new Error(`${cli.label} CLI (\`${cli.binary}\`) was not found on PATH.`);
};
