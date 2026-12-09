import { type ChildProcess, execFile } from "node:child_process";
import { realpath } from "node:fs/promises";
import { Readable } from "node:stream";

export type GitRunner = (cwd: string, ...args: string[]) => Promise<string>;

type RunOptions = {
	index?: string;
	input?: Buffer | Readable;
	maxBuffer?: number;
	expectedExitCodes?: number[];
};

export const hasErrorCode = (error: unknown, code: number | string) => error instanceof Error && "code" in error && error.code === code;

export const environmentWithoutGit = () => Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));

const gitEnvironment = (index?: string) => {
	const environment: NodeJS.ProcessEnv = { ...environmentWithoutGit(), GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1" };
	if (index) environment.GIT_INDEX_FILE = index;
	return environment;
};

const sendInput = (child: ChildProcess, input: RunOptions["input"], reject: (error: Error) => void) => {
	child.stdin?.on("error", () => {});
	if (!(input instanceof Readable)) {
		child.stdin?.end(input);
		return;
	}
	input.on("error", (error) => {
		child.kill();
		reject(error);
	});
	child.on("close", () => input.destroy());
	if (child.stdin) input.pipe(child.stdin);
};

export const runBytes = (cwd: string, args: string[], options: RunOptions = {}): Promise<Buffer> => {
	return new Promise((resolve, reject) => {
		const child = execFile(
			"git",
			args,
			{ cwd, encoding: "buffer", maxBuffer: options.maxBuffer ?? 32 * 1024 * 1024, timeout: 15_000, env: gitEnvironment(options.index) },
			(error, stdout) => {
				const expected = typeof error?.code === "number" && options.expectedExitCodes?.includes(error.code);
				if (error && !expected) reject(error);
				else resolve(stdout);
			},
		);
		sendInput(child, options.input, reject);
	});
};

export const git: GitRunner = async (cwd, ...args) => (await runBytes(cwd, args)).toString("utf8");

const isUnbornHead = async (run: GitRunner, root: string) => {
	const ref = (await run(root, "symbolic-ref", "HEAD")).trim();
	try {
		await run(root, "show-ref", "--verify", "--quiet", ref);
		return false;
	} catch (error) {
		if (hasErrorCode(error, 1)) return true;
		throw error;
	}
};

export const readHead = async (run: GitRunner, root: string): Promise<string | null> => {
	try {
		return (await run(root, "rev-parse", "--verify", "--quiet", "HEAD^{commit}")).trim();
	} catch (error) {
		if (!hasErrorCode(error, 1)) throw error;
		if (await isUnbornHead(run, root)) return null;
		throw error;
	}
};

export const headTree = async (run: GitRunner, root: string, head: string | null) => {
	if (!head) return (await run(root, "mktree")).trim();
	return (await run(root, "rev-parse", `${head}^{tree}`)).trim();
};

// Git prints C:/... on Windows; identity checks compare against the native real path.
export const canonicalRoot = async (run: GitRunner, cwd: string): Promise<string> =>
	realpath((await run(cwd, "rev-parse", "--show-toplevel")).replace(/\n$/, ""));

export const getRepoRoot = (cwd = process.cwd()): Promise<string> => canonicalRoot(git, cwd);

export const resolveCommit = async (root: string, ref: string): Promise<string> => {
	try {
		return (await git(root, "rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`)).trim();
	} catch {
		throw new Error("Missing or invalid commit reference. Fetch/restore it explicitly before reviewing.");
	}
};

export const treeEntries = async (root: string, tree: string) => {
	const records = (await git(root, "ls-tree", "-r", "-z", tree)).split("\0").filter(Boolean);
	return records.map((record) => {
		const match = record.match(/^(\d{6}) (blob|commit) ([a-f0-9]+)\t([\s\S]+)$/);
		if (!match?.[1] || !match[3] || !match[4]) throw new Error("Malformed tree entry.");
		return { mode: match[1], oid: match[3], path: match[4] };
	});
};
