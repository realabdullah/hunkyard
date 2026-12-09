import { type ExecFileException, execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, realpath } from "node:fs/promises";
import { delimiter, isAbsolute, join, relative, resolve, sep } from "node:path";
import { type ReviewSession, SessionSchema } from "@hunkyard/domain";

export class CliError extends Error {
	readonly details: string;

	constructor(message: string, details: string) {
		super(message);
		this.name = "CliError";
		this.details = details;
	}
}

const isNodeWarningLine = (line: string) =>
	/^\(node:\d+\)\s+ExperimentalWarning:/.test(line) || line === "(Use `node --trace-warnings ...` to show where the warning was created)";

const cleanStderr = (stderr: string) =>
	stderr
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter((line) => line.length > 0 && !isNodeWarningLine(line));

const extractStdoutError = (stdout: string): string | undefined => {
	if (!stdout.trim()) return undefined;
	try {
		const parsed: unknown = JSON.parse(stdout);
		if (parsed && typeof parsed === "object" && "error" in parsed && typeof parsed.error === "string" && parsed.error.trim())
			return parsed.error.trim();
	} catch {
		return undefined;
	}
	return undefined;
};

const failureStatus = (error: ExecFileException, aborted: boolean) => {
	if (aborted) return "Cancelled";
	if (error.killed) return "Timed out";
	if (error.code !== undefined) return `Exit code: ${String(error.code)}`;
	if (error.signal) return `Signal: ${error.signal}`;
	return error.message;
};

const describeCliFailure = (
	command: string,
	commandArgs: string[],
	error: ExecFileException,
	stdout: string,
	stderr: string,
	aborted: boolean,
): CliError => {
	const cleaned = cleanStderr(stderr);
	const stdoutError = extractStdoutError(stdout);
	const reason = cleaned[0] ?? stdoutError ?? (error.message.trim() || undefined);
	const details = [
		`Command: ${command} ${commandArgs.join(" ")}`,
		failureStatus(error, aborted),
		stderr.trim() ? `stderr:\n${stderr.trim()}` : "",
		stdoutError ? `session error: ${stdoutError}` : "",
	]
		.filter(Boolean)
		.join("\n");
	if (aborted) return new CliError("Hunkyard command was cancelled.", details);
	if (error.killed)
		return new CliError("Hunkyard command timed out. Check the Hunkyard output channel for details; no changes were applied.", details);
	const message = reason
		? `Hunkyard command failed: ${reason}`
		: "Hunkyard command failed. Check the Hunkyard output channel for details; no changes were applied.";
	return new CliError(message, details);
};

const parseCliOutput = (command: string, commandArgs: string[], stdout: string, stderr: string): unknown => {
	try {
		return JSON.parse(stdout) as unknown;
	} catch {
		const details = [
			`Command: ${command} ${commandArgs.join(" ")}`,
			stderr.trim() ? `stderr:\n${stderr.trim()}` : "",
			stdout.trim() ? `stdout:\n${stdout.trim().slice(0, 1000)}` : "stdout: <empty>",
		]
			.filter(Boolean)
			.join("\n");
		throw new CliError("Hunkyard CLI returned invalid JSON.", details);
	}
};

export const assertExtensionAccess = (trusted: boolean, scheme: string) => {
	if (!trusted || scheme !== "file") throw new Error("Hunkyard requires a trusted local filesystem workspace.");
};
export const trustedExecutable = (configured: unknown, fallback: "hunkyard" | "node" = "hunkyard") => {
	const executable = configured === undefined ? fallback : configured;
	if (typeof executable !== "string" || !executable.trim() || executable.includes("\0") || (executable !== fallback && !isAbsolute(executable)))
		throw new Error("Choose an absolute installed CLI executable in user settings.");
	return executable;
};
export const assertExternalExecutable = (root: string, executable: string) => {
	if (executable === "hunkyard") return;
	const path = relative(resolve(root), resolve(executable));
	if (!isAbsolute(path) && path !== ".." && !path.startsWith(`..${sep}`)) throw new Error("CLI executable must be outside the reviewed workspace.");
};
export const resolveExecutable = async (root: string, executable: string): Promise<string> => {
	const canonicalRoot = await realpath(root);
	const choices = isAbsolute(executable)
		? [executable]
		: (process.env.PATH ?? "")
				.split(delimiter)
				.filter(isAbsolute)
				.map((path) => join(path, executable));
	for (const choice of choices) {
		try {
			const canonical = await realpath(choice);
			assertExternalExecutable(canonicalRoot, canonical);
			await access(canonical, canonical.endsWith(".mjs") ? constants.R_OK : constants.X_OK);
			return canonical;
		} catch {
			/* Try another installed executable; workspace paths are never executed. */
		}
	}
	throw new Error("Installed CLI not found outside the workspace. Configure its absolute path in user settings.");
};
export const runCli = (executable: string, root: string, args: string[], signal?: AbortSignal, nodeExecutable = "node"): Promise<unknown> =>
	resolveExecutable(root, executable).then(async (installed) => {
		const script = installed.endsWith(".mjs");
		const command = script ? await resolveExecutable(root, nodeExecutable) : installed;
		const commandArgs = [...(script ? [installed] : []), ...args, "--repo", root, "--json"];
		return new Promise((resolveResult, reject) => {
			execFile(
				command,
				commandArgs,
				{
					cwd: root,
					shell: false,
					...(signal ? { signal } : {}),
					timeout: 600000,
					maxBuffer: 16 * 1024 * 1024,
				},
				(error, stdout, stderr) => {
					if (error) {
						reject(describeCliFailure(command, commandArgs, error, stdout, stderr, Boolean(signal?.aborted || error.name === "AbortError")));
						return;
					}
					try {
						resolveResult(parseCliOutput(command, commandArgs, stdout, stderr));
					} catch (parseError) {
						reject(parseError);
					}
				},
			);
		});
	});
export const frozenFindingSource = (session: ReviewSession, findingId: string) => {
	const parsed = SessionSchema.parse(session);
	const finding = parsed.findings.find((entry) => entry.id === findingId);
	if (!finding) throw new Error("Finding not found in the retained run.");
	const change = parsed.snapshot.changes.find((entry) => (finding.side === "old" ? entry.oldPath : entry.newPath) === finding.file);
	const oid = finding.side === "old" ? change?.oldOid : change?.newOid;
	const source = parsed.snapshot.sources.find((entry) => entry.oid === oid)?.text;
	return {
		text: source ?? parsed.snapshot.diff,
		line: source ? finding.line : 1,
		path: finding.file,
	};
};
