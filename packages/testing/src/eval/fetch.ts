import { execFile } from "node:child_process";
import { mkdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { EvalCase } from "./manifest";

const execute = promisify(execFile);

export const evalCacheRoot = () => process.env.HUNKYARD_EVAL_CACHE ?? join(process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache"), "hunkyard-eval");

export const caseRepoPath = (cache: string, item: EvalCase) => join(cache, item.repo.replace("https://github.com/", "").replace("/", "__"));

const git = async (cwd: string, ...args: string[]) => {
	const { stdout } = await execute("git", args, {
		cwd,
		encoding: "utf8",
		maxBuffer: 64 * 1024 * 1024,
		timeout: 600_000,
		env: {
			...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_"))),
			GIT_CONFIG_NOSYSTEM: "1",
			GIT_CONFIG_GLOBAL: "/dev/null",
			GIT_TERMINAL_PROMPT: "0",
		},
	});
	return stdout;
};

const exists = (path: string) =>
	stat(path).then(
		() => true,
		() => false,
	);
const hasCommit = (root: string, sha: string) =>
	git(root, "cat-file", "-e", `${sha}^{commit}`).then(
		() => true,
		() => false,
	);

const prepareRepo = async (root: string, url: string) => {
	if (await exists(join(root, ".git"))) return;
	await mkdir(root, { recursive: true });
	await git(root, "init", "--template=", "--quiet");
	await git(root, "remote", "add", "origin", url);
};

/** Line numbers the commit adds to `file`, from a zero-context diff against its parent. */
export const addedLines = (diff: string) => {
	const lines: number[] = [];
	for (const match of diff.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
		const start = Number(match[1]);
		const count = match[2] === undefined ? 1 : Number(match[2]);
		for (let offset = 0; offset < count; offset += 1) lines.push(start + offset);
	}
	return lines;
};

const numstatLines = (numstat: string) =>
	numstat
		.trim()
		.split("\n")
		.filter(Boolean)
		.reduce((total, row) => {
			const [added = "0", removed = "0"] = row.split("\t");
			return total + (Number(added) || 0) + (Number(removed) || 0);
		}, 0);

/** Confirms the pinned commit, its parent, its size and (for bugs) that the window sits on lines the commit added. */
export const verifyCase = async (root: string, item: EvalCase) => {
	const parent = (await git(root, "rev-parse", `${item.commit}^`)).trim();
	if (parent !== item.parent) throw new Error(`${item.id}: parent is ${parent}, manifest says ${item.parent}`);
	const changed = numstatLines(await git(root, "diff", "--numstat", "--no-renames", item.parent, item.commit));
	if (changed !== item.changedLines) throw new Error(`${item.id}: commit changes ${changed} lines, manifest says ${item.changedLines}`);
	if (item.kind === "clean") return;
	const added = addedLines(await git(root, "diff", "-U0", "--no-renames", item.parent, item.commit, "--", item.bug.file));
	if (!added.some((line) => line >= item.bug.startLine && line <= item.bug.endLine))
		throw new Error(`${item.id}: no line the commit added falls in ${item.bug.file}:${item.bug.startLine}-${item.bug.endLine}`);
};

export const isCached = async (cache: string, item: EvalCase) => {
	const root = caseRepoPath(cache, item);
	return (await exists(join(root, ".git"))) && (await hasCommit(root, item.commit)) && (await hasCommit(root, item.parent));
};

const fetchCommit = async (root: string, sha: string) => {
	for (let attempt = 0; attempt < 3; attempt += 1) {
		try {
			await git(root, "fetch", "--quiet", "--no-tags", "--depth=2", "origin", sha);
			return;
		} catch (error) {
			if (attempt === 2) throw error;
			await new Promise((resolve) => setTimeout(resolve, 2000 * (attempt + 1)));
		}
	}
};

const fetchRepoCases = async (items: EvalCase[], cache: string, log: (line: string) => void) => {
	const failures: string[] = [];
	for (const item of items) {
		const root = caseRepoPath(cache, item);
		try {
			await prepareRepo(root, `${item.repo}.git`);
			if (!(await isCached(cache, item))) await fetchCommit(root, item.commit);
			await verifyCase(root, item);
			log(`ok ${item.id}`);
		} catch (error) {
			failures.push(error instanceof Error ? error.message : String(error));
			log(`FAILED ${item.id}`);
		}
	}
	return failures;
};

/** fetches only each pinned commit and its parent (depth 2) into the cache; source never enters this repository. */
export const fetchEvalCases = async (cases: EvalCase[], cache = evalCacheRoot(), log: (line: string) => void = () => {}, concurrency = 2) => {
	const byRepo = new Map<string, EvalCase[]>();
	for (const item of cases) byRepo.set(item.repo, [...(byRepo.get(item.repo) ?? []), item]);
	const queue = [...byRepo.values()];
	const failures: string[] = [];
	const workers = Array.from({ length: Math.min(Math.max(1, concurrency), queue.length) }, async () => {
		for (let batch = queue.shift(); batch; batch = queue.shift()) {
			failures.push(...(await fetchRepoCases(batch, cache, log)));
		}
	});
	await Promise.all(workers);
	return failures;
};
