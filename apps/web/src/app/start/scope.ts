import { type CaptureRequest, CaptureRequestSchema } from "@hunkyard/domain";

export type ScopeKind = CaptureRequest["kind"] | "pull-request";

export type ScopeDraft = {
	kind: ScopeKind;
	baseRef: string;
	from: string;
	to: string;
	pullRequest: string;
	includeUntracked: boolean;
	onlyPaths: boolean;
	paths: string;
};

/** Plain names for each scope: `menu` in the picker, `token` on the Start line, `phrase` after "Review". */
export const scopeLabels: Record<ScopeKind, { menu: string; token: string; phrase: string; detail: string }> = {
	staged: { menu: "Staged changes", token: "staged", phrase: "staged changes", detail: "Exactly what git commit would take" },
	unstaged: { menu: "Unstaged edits", token: "unstaged", phrase: "unstaged edits", detail: "Work you haven’t staged yet" },
	"working-tree": { menu: "Everything local", token: "everything local", phrase: "everything local", detail: "Staged and unstaged, against HEAD" },
	branch: { menu: "This branch", token: "branch", phrase: "this branch", detail: "Compared with a base branch" },
	"commit-range": { menu: "Commit range", token: "commit range", phrase: "a commit range", detail: "Between any two refs" },
	"pull-request": { menu: "Pull request", token: "pull request", phrase: "a pull request", detail: "A GitHub pull request for this repository" },
};

export const scopeKinds = Object.keys(scopeLabels).filter((kind): kind is ScopeKind => kind in scopeLabels);

export const allowsUntracked = (kind: ScopeKind) => kind === "unstaged" || kind === "working-tree";

export const initialScope = (pullRequest: string | null): ScopeDraft => ({
	kind: pullRequest ? "pull-request" : "staged",
	baseRef: "main",
	from: "HEAD~1",
	to: "HEAD",
	pullRequest: pullRequest ?? "",
	includeUntracked: false,
	onlyPaths: false,
	paths: "",
});

const refsFor: Partial<Record<ScopeKind, (draft: ScopeDraft) => Partial<CaptureRequest>>> = {
	branch: (draft) => ({ baseRef: draft.baseRef.trim() }),
	"commit-range": (draft) => ({ from: draft.from.trim(), to: draft.to.trim() }),
};

/** Turns the Start form into the server's capture request, or the reasons it can't be one. */
export const captureRequest = (draft: ScopeDraft): { ok: true; scope: CaptureRequest } | { ok: false; problems: string[] } => {
	if (draft.kind === "pull-request") return { ok: false, problems: ["A pull request is captured from GitHub, not from local Git."] };
	const parsed = CaptureRequestSchema.safeParse({
		kind: draft.kind,
		includeUntracked: allowsUntracked(draft.kind) && draft.includeUntracked,
		paths: draft.onlyPaths
			? draft.paths
					.split(/[\n,]/)
					.map((path) => path.trim())
					.filter(Boolean)
			: [],
		...refsFor[draft.kind]?.(draft),
	});
	if (parsed.success) return { ok: true, scope: parsed.data };
	return { ok: false, problems: parsed.error.issues.map((issue) => issue.message) };
};
