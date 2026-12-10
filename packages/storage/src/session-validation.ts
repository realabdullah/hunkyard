import { createHash } from "node:crypto";
import { excludedPath, ModelTargetSchema, type ReviewSession, validateFindings, validateReviewProvenance, validateTarget } from "@hunkyard/domain";
import { validateSnapshot } from "./snapshot-validation";

type Finding = ReviewSession["findings"][number];

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** rebuilds the hashed policy bundle with its original key order. */
const policyBundle = (policy: ReviewSession["policy"]) => {
	const bundle: Record<string, unknown> = {};
	if (policy.plugin) bundle.plugin = policy.plugin;
	bundle.version = policy.version;
	bundle.instructions = policy.instructions;
	bundle.sources = policy.sources;
	bundle.exclusions = policy.exclusions;
	if (policy.fileRules) bundle.fileRules = policy.fileRules;
	if (policy.conflicts) bundle.conflicts = policy.conflicts;
	if (policy.diagnostics) bundle.diagnostics = policy.diagnostics;
	return bundle;
};

const assertPolicyProvenance = (session: ReviewSession) => {
	const hashMatches = sha256(JSON.stringify(policyBundle(session.policy))) === session.policy.hash;
	if (!hashMatches || JSON.stringify(session.instructions) !== JSON.stringify(session.policy.instructions)) {
		throw new Error("Policy provenance integrity check failed.");
	}
};

const assertContextProvenance = (session: ReviewSession) => {
	const { context } = session;
	if (!context) return;
	if (context.snapshotId !== session.snapshot.id || context.policyHash !== session.policy.hash) {
		throw new Error("Context provenance does not match the originating review.");
	}
	if (context.semantic) {
		validateTarget(
			ModelTargetSchema.parse({ ...context.semantic, privacy: "local-only", cloudConsent: false, repository: session.target.repository }),
		);
	}
	if (context.entries?.some((entry) => entry.reason === "semantic") && !context.semantic) {
		throw new Error("Semantic context is missing local retrieval provenance.");
	}
	for (const entry of context.entries ?? []) {
		if (entry.endLine < entry.startLine || sha256(entry.text) !== entry.hash) throw new Error("Frozen context excerpt integrity check failed.");
	}
	if (context.entries && context.files.some((path) => !session.snapshot.files.includes(path))) {
		throw new Error("Context review coverage references an unknown changed file.");
	}
};

const belongsToRun = (session: ReviewSession, finding: Finding) => {
	if (finding.runId !== undefined && finding.runId !== session.runId) return false;
	return finding.contextManifestId === undefined || finding.contextManifestId === session.context?.id;
};

const matchesReviewer = (session: ReviewSession, finding: Finding) => {
	const { attributions } = finding;
	if (!attributions) return finding.model === session.target.model && finding.provider === session.target.provider;
	const routed = attributions.every((attribution) =>
		session.plan?.agents.some((route) => route.id === attribution.agent && JSON.stringify(route.target) === JSON.stringify(attribution.target)),
	);
	return routed && finding.model === attributions[0]?.target.model && finding.provider === attributions[0]?.target.provider;
};

const assertFindingProvenance = (session: ReviewSession) => {
	if (!session.findings.every((finding) => belongsToRun(session, finding))) {
		throw new Error("Finding run/context provenance does not match the originating review.");
	}
	const traced = (finding: Finding) =>
		finding.snapshotId === session.snapshot.id && finding.policyHash === session.policy.hash && matchesReviewer(session, finding);
	if (!session.findings.every(traced)) throw new Error("Finding provenance does not match the originating review.");
};

const assertDiagnosticsProvenance = (session: ReviewSession) => {
	const { diagnostics } = session;
	if (!diagnostics) return;
	const snapshotFiles = new Set(session.snapshot.files);
	if (diagnostics.items.some((item) => excludedPath(item.file, session.policy.exclusions))) {
		throw new Error("Session diagnostics reference an excluded source.");
	}
	if (diagnostics.items.some((item) => !snapshotFiles.has(item.file))) {
		throw new Error("Session diagnostics reference a file outside the frozen snapshot.");
	}
};

export const validateSessionIntegrity = (session: ReviewSession): void => {
	validateReviewProvenance(session);
	validateSnapshot(session.snapshot);
	validateFindings(session.snapshot, session.findings);
	assertPolicyProvenance(session);
	assertContextProvenance(session);
	assertDiagnosticsProvenance(session);
	assertFindingProvenance(session);
};
