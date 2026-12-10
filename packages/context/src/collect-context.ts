import { randomUUID } from "node:crypto";
import type { ContextManifest, DiagnosticsBundle, ModelTarget, ReviewPolicyBundle, ReviewSnapshot } from "@hunkyard/domain";
import { admitChangedFiles, availableEntries } from "./changed-files";
import type { ExcerptBudget } from "./excerpts";
import { addGraphContext } from "./graph-context";
import type { SemanticRetriever } from "./semantic";

export type ContextReader = {
	entries: { path: string; oid: string; mode: string }[];
	read: (oid: string) => Promise<string | null>;
	treeOid?: string | undefined;
	cachePath?: string | undefined;
};

export const collectContext = async (
	snapshot: ReviewSnapshot,
	policy: ReviewPolicyBundle,
	target: ModelTarget,
	reader: ContextReader,
	byteBudget = 24000,
	extra?: SemanticRetriever | { semantic?: SemanticRetriever | undefined; diagnostics?: DiagnosticsBundle | undefined },
): Promise<ContextManifest> => {
	const semantic = extra && "provenance" in extra ? extra : extra?.semantic;
	const diagnostics = extra && !("provenance" in extra) ? extra.diagnostics : undefined;
	const maxInputTokens = Math.max(1, Math.min(target.contextWindow ?? 128000, target.maxReviewTokens ?? 400000) - target.maxTokens);
	const omissions: ExcerptBudget["omissions"] = [...(snapshot.omissions ?? [])];
	const { files, promptBytes } = admitChangedFiles(snapshot, policy, maxInputTokens, omissions, diagnostics);
	const { available, excludedFiles } = availableEntries(snapshot, policy, reader.entries);
	const budget: ExcerptBudget = { entries: [], omissions, usedBytes: 0, promptBytes, maxInputTokens };
	const candidates = files.length
		? await addGraphContext({
				snapshot,
				files,
				available,
				read: reader.read,
				treeOid: reader.treeOid,
				cachePath: reader.cachePath,
				budget,
				byteBudget,
				semantic,
			})
		: 0;
	return {
		id: randomUUID(),
		snapshotId: snapshot.id,
		policyHash: policy.hash,
		promptVersion: "correctness-v2",
		files,
		excludedFiles,
		redacted: true,
		maxInputTokens,
		createdAt: new Date().toISOString(),
		entries: budget.entries,
		omissions: budget.omissions,
		usedBytes: budget.usedBytes,
		...(semantic ? { semantic: { ...semantic.provenance, candidates } } : {}),
	};
};
