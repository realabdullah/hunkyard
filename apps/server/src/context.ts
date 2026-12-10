import { createHash } from "node:crypto";
import { join } from "node:path";
import { collectContext, createSnapshotTools, projectSettings, type SemanticRetriever } from "@hunkyard/context";
import type { ContextManifest, DiagnosticsBundle, ModelTarget, ReviewPolicyBundle, ReviewSnapshot, SnapshotToolExecutor } from "@hunkyard/domain";
import { runBytes, treeEntries } from "@hunkyard/git";

const frozenTreeEntries = async (snapshot: ReviewSnapshot) => {
	if (snapshot.pullRequest) return undefined;
	return treeEntries(snapshot.repoRoot, snapshot.indexTree).catch(() => undefined);
};

const readSmallTextBlob = async (repoRoot: string, oid: string) => {
	try {
		const size = Number((await runBytes(repoRoot, ["cat-file", "-s", oid])).toString().trim());
		if (size > 100000) return null;
		const bytes = await runBytes(repoRoot, ["cat-file", "blob", oid]);
		if (bytes.includes(0)) return null;
		return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	} catch {
		return null;
	}
};

export const buildFrozenContext = async (
	snapshot: ReviewSnapshot,
	policy: ReviewPolicyBundle,
	target: ModelTarget,
	previous?: ContextManifest,
	extra?: SemanticRetriever | { semantic?: SemanticRetriever | undefined; diagnostics?: DiagnosticsBundle | undefined },
): Promise<ContextManifest> => {
	const entries = await frozenTreeEntries(snapshot);
	const context = await collectContext(
		snapshot,
		policy,
		target,
		{
			entries: entries ?? [],
			read: (oid) => readSmallTextBlob(snapshot.repoRoot, oid),
			...(entries ? { treeOid: snapshot.indexTree, cachePath: join(snapshot.repoRoot, ".hunkyard", "sqlite", "code-graph.db") } : {}),
		},
		(await projectSettings(snapshot.repoRoot)).contextBytes,
		extra,
	);
	if (entries) return context;
	const paths = previous?.entries?.map((entry) => entry.path) ?? snapshot.files;
	for (const path of new Set(paths))
		context.omissions?.push({
			path,
			reason: "Frozen Git navigation tree unavailable (for example after pruning); retained changed sources remain reviewable",
		});
	return context;
};

export const createFrozenSnapshotTools = async (snapshot: ReviewSnapshot, exclusions: string[]): Promise<SnapshotToolExecutor> => {
	const entries = (await frozenTreeEntries(snapshot)) ?? [];
	return createSnapshotTools({
		snapshot,
		exclusions,
		entries,
		read: (oid) => readSmallTextBlob(snapshot.repoRoot, oid),
		...(entries.length ? { cachePath: join(snapshot.repoRoot, ".hunkyard", "sqlite", "code-graph.db") } : {}),
	});
};

export const withSessionRules = (policy: ReviewPolicyBundle, rules: string[]): ReviewPolicyBundle => {
	const text = rules.join("\n");
	const ruleSource = {
		path: "session://approved-rules",
		hash: createHash("sha256").update(text).digest("hex"),
		truncated: false,
		format: "session-approved",
		content: text,
	};
	// Key order is part of the stored policy hash, so optional fields keep their fixed positions.
	const bundle = {
		...(policy.plugin ? { plugin: policy.plugin } : {}),
		version: policy.version,
		instructions: [...policy.instructions, `User-approved session rules:\n${text}`],
		sources: [...policy.sources, ruleSource],
		exclusions: policy.exclusions,
		...(policy.fileRules ? { fileRules: policy.fileRules } : {}),
		...(policy.conflicts ? { conflicts: policy.conflicts } : {}),
		...(policy.diagnostics ? { diagnostics: policy.diagnostics } : {}),
	};
	return { ...bundle, hash: createHash("sha256").update(JSON.stringify(bundle)).digest("hex") };
};
