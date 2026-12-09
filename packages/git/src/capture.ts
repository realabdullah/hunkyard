import { type CaptureRequest, CaptureRequestSchema, type ReviewSnapshot } from "@hunkyard/domain";
import { type GitRunner, getRepoRoot, git, headTree, readHead, resolveCommit } from "./commands";
import { freezeLocalTree } from "./local-tree";
import { snapshotTrees } from "./snapshot";

const captureAttempts = 3;

export const createStagedCapture =
	(run: GitRunner) =>
	async (cwd: string): Promise<ReviewSnapshot> => {
		const root = (await run(cwd, "rev-parse", "--show-toplevel")).replace(/\n$/, "");
		for (let attempt = 0; attempt < captureAttempts; attempt += 1) {
			const headSha = await readHead(run, root);
			const indexTree = (await run(root, "write-tree")).trim();
			if ((await readHead(run, root)) !== headSha) continue;
			const baseTree = await headTree(run, root, headSha);
			return snapshotTrees({ run, root, headSha, baseTree, indexTree, request: CaptureRequestSchema.parse({}) });
		}
		throw new Error("HEAD changed repeatedly during staged capture. Retry when the repository is stable.");
	};

export const captureStaged = createStagedCapture(git);

const mergeBase = async (root: string, from: string, to: string) => {
	try {
		return (await git(root, "merge-base", from, to)).trim();
	} catch {
		throw new Error("Branch has no merge-base with the selected reference.");
	}
};

const captureCommitMessages = async (root: string, base: string, to: string): Promise<string[]> => {
	try {
		const raw = await git(root, "log", "--format=%B%x1e", "--max-count=50", `${base}..${to}`);
		return raw
			.split("\x1e")
			.map((entry) => entry.trim().slice(0, 4000))
			.filter(Boolean);
	} catch {
		return [];
	}
};

const captureCommits = async (root: string, request: CaptureRequest, exclusions: string[]) => {
	const isBranch = request.kind === "branch";
	const to = await resolveCommit(root, isBranch ? "HEAD" : (request.to ?? ""));
	const from = await resolveCommit(root, isBranch ? (request.baseRef ?? "") : (request.from ?? ""));
	const base = isBranch ? await mergeBase(root, from, to) : from;
	const snapshot = await snapshotTrees({
		run: git,
		root,
		headSha: to,
		baseTree: (await git(root, "rev-parse", `${base}^{tree}`)).trim(),
		indexTree: (await git(root, "rev-parse", `${to}^{tree}`)).trim(),
		request,
		exclusions,
	});
	const commitMessages = await captureCommitMessages(root, base, to);
	return { ...snapshot, baseSha: base, comparisonSha: from, ...(commitMessages.length ? { commitMessages } : {}) };
};

const isSparseCheckout = async (root: string) => (await git(root, "config", "--get", "core.sparseCheckout").catch(() => "")).trim() === "true";

const assertLocalCaptureAllowed = async (root: string, request: CaptureRequest) => {
	if (request.kind !== "staged" && (await isSparseCheckout(root))) {
		throw new Error("Working scopes in sparse checkout require a full checkout; staged/branch/range scopes remain available.");
	}
	if ((await git(root, "ls-files", "--unmerged", "-z")).length) {
		throw new Error("Unresolved merge conflicts. Resolve the index before capturing local changes.");
	}
};

const captureWorkingOnce = async (root: string, request: CaptureRequest, exclusions: string[]): Promise<ReviewSnapshot | null> => {
	const headSha = await readHead(git, root);
	const indexTree = (await git(root, "write-tree")).trim();
	const baseTree = await headTree(git, root, headSha);
	if (request.kind === "staged") {
		if ((await readHead(git, root)) !== headSha) return null;
		return snapshotTrees({ run: git, root, headSha, baseTree, indexTree, request, exclusions });
	}
	const first = await freezeLocalTree(root, indexTree, request.includeUntracked);
	const second = await freezeLocalTree(root, indexTree, request.includeUntracked);
	if (first.fingerprint !== second.fingerprint) return null;
	if ((await readHead(git, root)) !== headSha) return null;
	if ((await git(root, "write-tree")).trim() !== indexTree) return null;
	const snapshot = await snapshotTrees({
		run: git,
		root,
		headSha,
		baseTree: request.kind === "unstaged" ? indexTree : baseTree,
		indexTree: first.tree,
		request,
		exclusions,
	});
	return {
		...snapshot,
		sourceIndexTree: indexTree,
		diagnostics: [
			...(snapshot.diagnostics ?? []),
			"Working content captured byte-exactly; clean filters and CRLF normalization are disabled. Dirty submodule files and untracked .hunkyard/ internal state are outside this scope.",
		],
	};
};

const captureWorking = async (root: string, request: CaptureRequest, exclusions: string[]) => {
	await assertLocalCaptureAllowed(root, request);
	for (let attempt = 0; attempt < captureAttempts; attempt += 1) {
		const snapshot = await captureWorkingOnce(root, request, exclusions);
		if (snapshot) return snapshot;
	}
	throw new Error("Working tree/index/HEAD changed repeatedly during capture. Retry when stable.");
};

export const captureSnapshot = async (cwd: string, input: unknown = {}, exclusions: string[] = []): Promise<ReviewSnapshot> => {
	const request = CaptureRequestSchema.parse(input);
	const root = await getRepoRoot(cwd);
	if (request.kind === "branch" || request.kind === "commit-range") return captureCommits(root, request, exclusions);
	return captureWorking(root, request, exclusions);
};

export const stagedTreeIsCurrent = async (snapshot: ReviewSnapshot): Promise<boolean> =>
	snapshot.scope === "staged" && (await git(snapshot.repoRoot, "write-tree")).trim() === snapshot.indexTree;
