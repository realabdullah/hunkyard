import { createHash, randomUUID } from "node:crypto";
import { type CaptureRequest, diffSections, excludedPath, type ReviewSnapshot, type SnapshotFileChange } from "@hunkyard/domain";
import { type GitRunner, runBytes } from "./commands";
import { parseChanges } from "./manifest";

type SnapshotSource = ReviewSnapshot["sources"][number];
type Omission = NonNullable<ReviewSnapshot["omissions"]>[number];
type SourceRead = { sources: SnapshotSource[] } | { reason: string };

export type TreeComparison = {
	run: GitRunner;
	root: string;
	headSha: string | null;
	baseTree: string;
	indexTree: string;
	request: CaptureRequest;
	exclusions?: string[];
};

type SnapshotContent = {
	diff: string;
	sources: SnapshotSource[];
	sourceBytes: number;
	omissions: Omission[];
	diagnostics: string[];
};

const mediaFile = /\.(?:svg|png|jpe?g|gif|webp|avif|ico|bmp|tiff?|heic|mp4|m4v|mov|webm|mp3|m4a|wav|ogg|flac)$/i;
const lfsPointer = /^version https:\/\/git-lfs.github.com\/spec\/v1\r?\n/;
const submoduleMode = "160000";
const symlinkMode = "120000";
const maxSourceBytesPerFile = 1_000_000;
const maxSourceBytesPerSnapshot = 8 * 1024 * 1024;
const maxDiffBytes = 350_000;

const diffOptions = (request: CaptureRequest) => [
	"--literal-pathspecs",
	"-c",
	"core.quotePath=true",
	"diff",
	"--no-ext-diff",
	"--no-textconv",
	"--no-color",
	"--no-relative",
	"--ignore-submodules=none",
	`--find-renames=${request.renameThreshold}%`,
	"--diff-algorithm=myers",
	"--no-indent-heuristic",
	"--full-index",
];

const changePath = (change: SnapshotFileChange) => {
	const path = change.newPath ?? change.oldPath;
	if (!path) throw new Error("Git change has no path.");
	return path;
};

const hasMode = (change: SnapshotFileChange, mode: string) => change.oldMode === mode || change.newMode === mode;

const decodedBytes = (sources: SnapshotSource[]) => sources.reduce((total, source) => total + Buffer.from(source.bytes, "base64").length, 0);

const listChanges = async (comparison: TreeComparison) => {
	const { run, root, baseTree, indexTree, request } = comparison;
	const raw = await run(root, ...diffOptions(request), "--raw", "--no-abbrev", "-z", baseTree, indexTree, "--");
	const numstat = await run(root, ...diffOptions(request), "--no-renames", "--numstat", "-z", baseTree, indexTree, "--");
	const changes = parseChanges(raw, numstat);
	if (!changes.length) throw new Error(`No ${request.kind} changes to review.`);
	return changes;
};

const skipReason = (comparison: TreeComparison, change: SnapshotFileChange, path: string) => {
	const { request, exclusions = [] } = comparison;
	const paths = [change.oldPath, change.newPath];
	if (request.paths.length && !paths.some((candidate) => excludedPath(candidate, request.paths))) return "Outside selected paths";
	if (paths.some((candidate) => excludedPath(candidate, exclusions))) return "Explicit project exclusion";
	if (hasMode(change, submoduleMode)) return "Submodule pointer; nested content is not part of this snapshot";
	if (mediaFile.test(path)) return "Image or media file; not reviewed";
	if (change.binary) return "Binary source; no text review";
	return null;
};

const utf8Text = (bytes: Buffer) => {
	if (bytes.includes(0)) return null;
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	} catch {
		return null;
	}
};

const readBlob = async (comparison: TreeComparison, oid: string, usedBytes: number): Promise<{ source: SnapshotSource } | { reason: string }> => {
	const { run, root } = comparison;
	const size = Number((await run(root, "cat-file", "-s", oid)).trim());
	if (!Number.isSafeInteger(size) || size > maxSourceBytesPerFile || size + usedBytes > maxSourceBytesPerSnapshot) {
		return { reason: "Source retention budget (1 MB/file, 8 MiB/snapshot)" };
	}
	const bytes = await runBytes(root, ["cat-file", "blob", oid]);
	const text = utf8Text(bytes);
	if (text === null) return { reason: "Binary or non-UTF-8 source" };
	if (lfsPointer.test(text)) return { reason: "LFS pointer; object content is not downloaded" };
	return { source: { oid, bytes: bytes.toString("base64"), text } };
};

const readSources = async (comparison: TreeComparison, change: SnapshotFileChange, content: SnapshotContent): Promise<SourceRead> => {
	const sources: SnapshotSource[] = [];
	for (const oid of new Set([change.oldOid, change.newOid])) {
		if (!oid || content.sources.some((source) => source.oid === oid)) continue;
		const read = await readBlob(comparison, oid, content.sourceBytes + decodedBytes(sources));
		if ("reason" in read) return read;
		sources.push(read.source);
	}
	return { sources };
};

const readPatch = async (comparison: TreeComparison, change: SnapshotFileChange, changes: SnapshotFileChange[]) => {
	const { run, root, baseTree, indexTree, request } = comparison;
	const paths = [change.oldPath, change.newPath].filter((path): path is string => path !== null);
	const diff = await run(
		root,
		...diffOptions(request),
		"--src-prefix=a/",
		"--dst-prefix=b/",
		"--submodule=short",
		"--unified=5",
		baseTree,
		indexTree,
		"--",
		...new Set(paths),
	);
	return diffSections({ diff, changes })
		.filter((section) => section.oldPath === change.oldPath && section.newPath === change.newPath)
		.map((section) => section.text)
		.join("");
};

const addChange = async (comparison: TreeComparison, change: SnapshotFileChange, changes: SnapshotFileChange[], content: SnapshotContent) => {
	const path = changePath(change);
	const skipped = skipReason(comparison, change, path);
	if (skipped) return skipped;
	const read = await readSources(comparison, change, content);
	if ("reason" in read) return read.reason;
	const patch = await readPatch(comparison, change, changes);
	if (Buffer.byteLength(content.diff + patch) > maxDiffBytes) return "Diff budget (350 KB/snapshot)";
	content.diff += patch;
	content.sources.push(...read.sources);
	content.sourceBytes += decodedBytes(read.sources);
	if (hasMode(change, symlinkMode)) content.diagnostics.push(`${path}: symlink target text only; never dereferenced`);
	return null;
};

const collectContent = async (comparison: TreeComparison, changes: SnapshotFileChange[]) => {
	const content: SnapshotContent = { diff: "", sources: [], sourceBytes: 0, omissions: [], diagnostics: [] };
	for (const change of changes) {
		const reason = await addChange(comparison, change, changes, content);
		if (reason) content.omissions.push({ path: changePath(change), reason });
	}
	return content;
};

export const snapshotTrees = async (comparison: TreeComparison): Promise<ReviewSnapshot> => {
	const { run, root, headSha, baseTree, indexTree, request } = comparison;
	const changes = await listChanges(comparison);
	const { diff, sources, omissions, diagnostics } = await collectContent(comparison, changes);
	return {
		version: 2,
		id: randomUUID(),
		scope: request.kind,
		capture: request,
		omissions,
		diagnostics,
		repoRoot: root,
		repositoryGitDir: (await run(root, "rev-parse", "--path-format=absolute", "--git-common-dir")).replace(/\n$/, ""),
		headSha,
		baseTree,
		indexTree,
		diff,
		diffHash: createHash("sha256").update(diff).digest("hex"),
		files: changes.map(changePath),
		changes,
		sources,
		gitVersion: (await run(root, "--version")).trim(),
		createdAt: new Date().toISOString(),
	};
};
