import { createHash } from "node:crypto";
import { constants, type Stats } from "node:fs";
import { lstat, mkdtemp, open, readlink, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import type { Readable } from "node:stream";
import { getRepoRoot, git, hasErrorCode, resolveCommit, runBytes, treeEntries } from "./commands";

type TreeEntry = { path: string; mode: string; oid: string };
type ModeSettings = { trackMode: boolean; trackLinks: boolean };

const symlinkMode = "120000";
const maxWorkingPaths = 20000;

const hashObject = async (root: string, input: Buffer | Readable) => {
	const oid = await runBytes(root, ["hash-object", "-w", "--stdin", "--no-filters"], { input });
	return oid.toString().trim();
};

const assertNoSymlinkAncestor = async (root: string, path: string) => {
	const location = join(root, path);
	const parent = relative(await realpath(root), await realpath(dirname(location)));
	// A different Windows drive yields an absolute relative path.
	if (parent === ".." || parent.startsWith(`..${sep}`) || isAbsolute(parent)) throw new Error("Working source escapes repository root.");
	let cursor = root;
	for (const segment of path.split("/").slice(0, -1)) {
		cursor = join(cursor, segment);
		if ((await lstat(cursor)).isSymbolicLink()) throw new Error("Working source has a symlink ancestor.");
	}
};

const hashRegularFile = async (root: string, location: string) => {
	const handle = await open(location, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
	try {
		if (!(await handle.stat()).isFile()) throw new Error("Working source is not a regular file.");
		return await hashObject(root, handle.createReadStream({ autoClose: false }));
	} finally {
		await handle.close();
	}
};

/** never follows a symlinked ancestor; a leaf link is captured as its link text. */
const workingBlob = async (root: string, path: string): Promise<string | null> => {
	const location = join(root, path);
	try {
		await assertNoSymlinkAncestor(root, path);
		const stat = await lstat(location);
		if (stat.isSymbolicLink()) {
			const target = await readlink(location);
			// Git for Windows records link text with forward slashes; match it.
			return await hashObject(root, Buffer.from(process.platform === "win32" ? target.replaceAll("\\", "/") : target));
		}
		if (!stat.isFile()) throw new Error("Working source is not a regular file.");
		return await hashRegularFile(root, location);
	} catch (error) {
		if (hasErrorCode(error, "ENOENT")) return null;
		throw error;
	}
};

const submoduleCommit = async (root: string, entry: TreeEntry) => {
	const nested = join(root, entry.path);
	try {
		if ((await lstat(nested)).isSymbolicLink() || relative(await realpath(root), await realpath(nested)).startsWith("..")) {
			throw new Error("Unsafe submodule path");
		}
		if ((await realpath(await getRepoRoot(nested))) !== (await realpath(nested))) throw new Error("Uninitialized submodule");
		return await resolveCommit(nested, "HEAD");
	} catch {
		// a missing or uninitialized submodule keeps its index pointer
		return entry.oid;
	}
};

const workingMode = (stat: Stats, entry: TreeEntry, settings: ModeSettings) => {
	if (stat.isSymbolicLink()) return symlinkMode;
	if (!settings.trackLinks && entry.mode === symlinkMode) return symlinkMode;
	if (!settings.trackMode) return entry.mode;
	return stat.mode & 0o111 ? "100755" : "100644";
};

const captureEntry = async (root: string, entry: TreeEntry, settings: ModeSettings) => {
	if (entry.mode === "160000") return { mode: entry.mode, oid: await submoduleCommit(root, entry) };
	const oid = await workingBlob(root, entry.path);
	if (oid === null) return { mode: entry.mode, oid: "" };
	return { mode: workingMode(await lstat(join(root, entry.path)), entry, settings), oid };
};

const configFlag = async (root: string, key: string) => (await git(root, "config", "--get", key).catch(() => "true")).trim() !== "false";

const workingEntries = async (root: string, indexTree: string, includeUntracked: boolean) => {
	const tracked = await treeEntries(root, indexTree);
	if (!includeUntracked) return tracked;
	const untracked = (await git(root, "ls-files", "--others", "--exclude-standard", "-z"))
		.split("\0")
		.filter((path) => Boolean(path) && !path.startsWith(".hunkyard/"));
	return [...tracked, ...untracked.map((path) => ({ path, mode: "100644", oid: "" }))];
};

const indexRecord = (entry: TreeEntry, mode: string, oid: string) => {
	if (oid) return `${mode} ${oid}\t${entry.path}\0`;
	return `0 ${"0".repeat(entry.oid.length || 40)}\t${entry.path}\0`;
};

export const freezeLocalTree = async (root: string, indexTree: string, includeUntracked: boolean): Promise<{ tree: string; fingerprint: string }> => {
	const directory = await mkdtemp(join(tmpdir(), "hunkyard-index-"));
	const index = join(directory, "index");
	try {
		await runBytes(root, ["read-tree", indexTree], { index });
		const entries = await workingEntries(root, indexTree, includeUntracked);
		const settings = { trackMode: await configFlag(root, "core.filemode"), trackLinks: await configFlag(root, "core.symlinks") };
		if (entries.length > maxWorkingPaths) throw new Error("Working capture exceeds 20,000 paths. Use a staged/branch/range scope.");
		const updates: string[] = [];
		const fingerprint = createHash("sha256");
		for (const entry of entries.sort((a, b) => a.path.localeCompare(b.path, "en"))) {
			const { mode, oid } = await captureEntry(root, entry, settings);
			fingerprint.update(JSON.stringify([entry.path, mode, oid]));
			updates.push(indexRecord(entry, mode, oid));
		}
		await runBytes(root, ["update-index", "-z", "--index-info"], { index, input: Buffer.from(updates.join("")) });
		return {
			tree: (await runBytes(root, ["write-tree"], { index })).toString().trim(),
			fingerprint: fingerprint.digest("hex"),
		};
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
};
