import { createHash } from "node:crypto";
import { constants, type Stats } from "node:fs";
import { link, lstat, mkdir, open, readFile, realpath, rename, unlink } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import type { PatchProposal, ReviewSession } from "@hunkyard/domain";
import { git } from "./commands";
import { patchPreview } from "./patch-preview";

type ApplyStage = "writing" | "reserved" | "moved";
type Replacement = { proposal: PatchProposal; destination: string; path: string; temp: string; backup: string; original: Stats };

const maxPatchBytes = 50000;
const forbiddenSegments = ["..", ".", ".git", ".hunkyard", ""];

const digest = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");

const assertSafeName = (root: string, file: string, path: string) => {
	const unsafe =
		!path.startsWith(`${root}${sep}`) ||
		file.includes("\\") ||
		file.includes(":") ||
		file.split("/").some((part) => forbiddenSegments.includes(part));
	if (unsafe) throw new Error("Unsafe patch path.");
};

const assertRegularChain = async (root: string, file: string, path: string) => {
	let current = root;
	for (const part of file.split("/")) {
		current = join(current, part);
		const stat = await lstat(current);
		const expected = current === path ? stat.isFile() && stat.nlink === 1 : stat.isDirectory();
		if (stat.isSymbolicLink() || !expected) throw new Error("Patch refuses symlinks, hardlinks and non-regular files.");
	}
};

const safeFile = async (root: string, file: string) => {
	if ((await realpath(root)) !== root) throw new Error("Repository root changed.");
	const path = resolve(root, file);
	assertSafeName(root, file, path);
	await assertRegularChain(root, file, path);
	if ((await realpath(path)) !== path) throw new Error("Patch path escaped its repository.");
	return path;
};

const frozenBytes = (session: ReviewSession, file: string) => {
	const { changes, sources, omissions } = session.snapshot;
	const change = changes.find((entry) => entry.newPath === file);
	const source = sources.find((entry) => entry.oid === change?.newOid);
	if (
		!change ||
		change.binary ||
		!["100644", "100755"].includes(change.newMode ?? "") ||
		!source ||
		source.text === null ||
		omissions?.some((entry) => entry.path === file)
	) {
		throw new Error("Patches require an included regular text file on the new side of the frozen snapshot.");
	}
	const bytes = Buffer.from(source.bytes, "base64");
	if (bytes.length > maxPatchBytes || !bytes.equals(Buffer.from(source.text))) throw new Error("Patch source must be UTF-8 text under 50 KB.");
	return bytes;
};

const assertProvenance = (session: ReviewSession, proposal: PatchProposal, repository: string) => {
	const matches =
		session.snapshot.repoRoot === repository &&
		session.snapshot.id === proposal.snapshotId &&
		digest(frozenBytes(session, proposal.file)) === proposal.baseHash;
	if (!matches) throw new Error("Patch provenance disagrees with its frozen snapshot.");
};

const experimentsDirectory = async (repository: string) => {
	const parent = join(repository, ".hunkyard", "experiments");
	for (const path of [join(repository, ".hunkyard"), parent]) {
		await mkdir(path, { recursive: true, mode: 0o700 });
		if ((await lstat(path)).isSymbolicLink() || (await realpath(path)) !== path) throw new Error("Unsafe worktree directory.");
	}
	return parent;
};

const unreachableCommit = async (root: string, tree: string) => {
	const commit = await git(
		root,
		"-c",
		"user.name=Hunkyard",
		"-c",
		"user.email=local@hunkyard.invalid",
		"commit-tree",
		tree,
		"-m",
		"Approved Hunkyard isolated experiment",
	);
	return commit.trim();
};

const disabledFilters = async (root: string) => {
	const names = (await git(root, "config", "--name-only", "--get-regexp", "^filter\\..*\\.(smudge|process|required)$").catch(() => ""))
		.trim()
		.split("\n")
		.filter(Boolean);
	return names.flatMap((name) => ["-c", `${name}=${name.endsWith(".required") ? "false" : ""}`]);
};

const createExperiment = async (root: string, repository: string, session: ReviewSession, proposal: PatchProposal) => {
	if (session.snapshot.pullRequest) {
		throw new Error("Remote PR snapshots cannot create a local experiment; use an explicitly prepared local checkout.");
	}
	const parent = await experimentsDirectory(repository);
	const destination = join(parent, proposal.id);
	const commit = await unreachableCommit(root, session.snapshot.indexTree);
	const hooks = join(parent, `${proposal.id}-disabled-hooks`);
	await mkdir(hooks, { mode: 0o700 });
	const filters = await disabledFilters(root);
	await git(
		root,
		"-c",
		`core.hooksPath=${hooks}`,
		"-c",
		"core.fsmonitor=false",
		"-c",
		"core.autocrlf=false",
		"-c",
		"submodule.recurse=false",
		...filters,
		"worktree",
		"add",
		"--detach",
		"--",
		destination,
		commit,
	);
	return destination;
};

const writeTemp = async (temp: string, content: string, mode: number) => {
	const handle = await open(temp, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW, mode);
	try {
		await handle.writeFile(content);
		await handle.sync();
	} finally {
		await handle.close();
	}
};

const assertBackupIsOriginal = async ({ backup, original, proposal }: Replacement) => {
	const moved = await lstat(backup);
	const unchanged =
		moved.isFile() &&
		!moved.isSymbolicLink() &&
		moved.dev === original.dev &&
		moved.ino === original.ino &&
		digest(await readFile(backup)) === proposal.baseHash;
	if (!unchanged) throw new Error("File changed during apply. Original remains in the backup.");
};

const keepUncertainState = async (action: () => Promise<void>) => {
	try {
		await action();
	} catch {}
};

const rollback: Record<ApplyStage, (replacement: Replacement) => Promise<void>> = {
	writing: async () => {},
	// the empty reservation is ours; a changed one belongs to another process
	reserved: ({ backup }) =>
		keepUncertainState(async () => {
			if ((await lstat(backup)).size === 0) await unlink(backup);
		}),
	// a newer destination wins, so both files are kept
	moved: ({ backup, path }) => keepUncertainState(() => link(backup, path)),
};

const publishReplacement = async (replacement: Replacement) => {
	const { proposal, destination, path, temp, backup } = replacement;
	let stage: ApplyStage = "writing";
	try {
		await safeFile(destination, proposal.file);
		const reservation = await open(backup, "wx", 0o600);
		await reservation.close();
		stage = "reserved";
		await rename(path, backup);
		stage = "moved";
		await assertBackupIsOriginal(replacement);
		if ((await realpath(dirname(path))) !== dirname(path)) throw new Error("Parent directory changed during apply. Backup retained.");
		// an exclusive hardlink never replaces an editor-created destination
		await link(temp, path);
	} catch (error) {
		await rollback[stage](replacement);
		throw new Error(`${error instanceof Error ? error.message : "Patch refused."} Inspect ${backup} before retrying.`);
	}
};

const applyPatch = async (root: string, session: ReviewSession, proposal: PatchProposal, isolated: boolean) => {
	const repository = await realpath(root);
	assertProvenance(session, proposal, repository);
	const destination = isolated ? await createExperiment(root, repository, session, proposal) : repository;
	const path = await safeFile(destination, proposal.file);
	if (digest(await readFile(path)) !== proposal.baseHash)
		throw new Error("File hash conflict. Recompute the proposal; current edits were preserved.");
	const backup = `${path}.hunkyard-${proposal.id}.bak`;
	const temp = `${path}.hunkyard-${proposal.id}.tmp`;
	const original = await lstat(path);
	await writeTemp(temp, proposal.replacement, original.mode & 0o777);
	try {
		await publishReplacement({ proposal, destination, path, temp, backup, original });
		return { destination, backup };
	} finally {
		await unlink(temp);
	}
};

const describePatch = (root: string, session: ReviewSession, proposal: PatchProposal, isolated: boolean) => {
	if (isolated) {
		return `Run git commit-tree ${session.snapshot.indexTree} to create an unreachable local commit object, then git worktree add --detach .hunkyard/experiments/${proposal.id} <object>. Disable checkout hooks, smudge/process filters, CRLF conversion and recursive submodules. Replace ${proposal.file} there and retain its backup. Your branch/index are preserved; no tests or push. Remove the worktree explicitly when finished.`;
	}
	return `Replace only ${proposal.file} in ${root}. Retain original bytes at ${proposal.file}.hunkyard-${proposal.id}.bak. Index is unchanged. The path may be briefly absent; editor-created replacements cause refusal.`;
};

const preparePatch = async (root: string, session: ReviewSession, file: string, replacement: string) => {
	const before = frozenBytes(session, file);
	if (replacement.includes("\0") || Buffer.byteLength(replacement) > maxPatchBytes) {
		throw new Error("Replacement must be UTF-8 text under 50 KB without NUL bytes.");
	}
	if (replacement === before.toString()) throw new Error("Patch makes no change.");
	return { baseHash: digest(before), preview: await patchPreview(root, file, before.toString(), replacement) };
};

export const createPatchAdapter = (root: string) => ({
	source: (session: ReviewSession, file: string) => frozenBytes(session, file).toString(),
	prepare: (session: ReviewSession, file: string, replacement: string) => preparePatch(root, session, file, replacement),
	describe: (session: ReviewSession, proposal: PatchProposal, isolated: boolean) => describePatch(root, session, proposal, isolated),
	apply: (session: ReviewSession, proposal: PatchProposal, isolated: boolean) => applyPatch(root, session, proposal, isolated),
});
