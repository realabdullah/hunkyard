import { adaptiveAgents, classifyChange, scaledToolBudget } from "./change-classifier";
import type { FindingDraft } from "./finding";
import { validateFindings } from "./finding-validation";
import { ModelTargetSchema } from "./model-config";
import { excludedPath } from "./path-patterns";
import { type AgentId, planTokenBudget, profileAgents, profileTokenBudgets, type ReviewOptions, type ReviewPlan } from "./review-plan";
import type { Finding, Orchestration, ReviewSession } from "./session";
import { validateTarget } from "./targets";

const normalizedText = (text: string) => text.trim().toLowerCase().replace(/\s+/g, " ");

const stopWords = new Set(["the", "and", "for", "with", "that", "this", "from", "into", "when", "will", "not", "can", "may", "are", "was", "has"]);

const rootTokens = (finding: FindingDraft) => {
	const words = `${finding.title} ${finding.explanation}`
		.toLowerCase()
		.split(/[^a-z0-9_]+/)
		.filter((word) => word.length >= 3 && !stopWords.has(word));
	return new Set(words);
};

export const sameRootCause = (left: FindingDraft, right: FindingDraft) => {
	if (left.file !== right.file || left.side !== right.side) return false;
	if (Math.abs(left.line - right.line) > 3) return false;
	const a = rootTokens(left);
	const b = rootTokens(right);
	if (!a.size || !b.size) return false;
	let shared = 0;
	for (const token of a) if (b.has(token)) shared += 1;
	return shared / (a.size + b.size - shared) >= 0.35;
};

export const findingKey = (finding: FindingDraft) =>
	JSON.stringify([
		finding.file,
		finding.side,
		finding.line,
		normalizedText(finding.title),
		finding.evidence.trim(),
		normalizedText(finding.recommendation),
	]);

export const cancelAgentStates = (session: ReviewSession) => {
	for (const result of session.orchestration?.agents ?? []) {
		if (result.status === "queued" || result.status === "running") result.status = "cancelled";
	}
	if (session.orchestration) session.orchestration.usageComplete = false;
};

const sameJson = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

const plannedAgents = (options: ReviewOptions): AgentId[] => {
	if (options.workflow) return options.workflow.nodes.map((node) => node.agent);
	const specialists = profileAgents[options.profile];
	return options.verify ? [...specialists, "verifier"] : specialists;
};

const assertPlanBudget = (plan: ReviewPlan) => {
	// plans frozen before the configured total took precedence used the smaller of the two
	const legacyBudget = Math.min(plan.baseTarget.maxReviewTokens ?? 400000, plan.options.tokenBudget ?? profileTokenBudgets[plan.options.profile]);
	if (![planTokenBudget(plan.baseTarget, plan.options), legacyBudget].includes(plan.maxTokens)) throw new Error("Review plan token budget mismatch.");
};

const assertPlanRoutes = (plan: ReviewPlan) => {
	for (const route of plan.agents) {
		validateTarget(route.target);
		const target = ModelTargetSchema.parse({
			...plan.baseTarget,
			...plan.options.agentModels[route.id],
			privacy: plan.baseTarget.privacy,
			cloudConsent: plan.baseTarget.cloudConsent,
			repository: plan.baseTarget.repository,
		});
		if (!sameJson(target, route.target)) throw new Error("Review plan route provenance mismatch.");
	}
};

const assertPlan = (plan: ReviewPlan, session: ReviewSession, expectedAgents: AgentId[]) => {
	if (!sameJson(plan.baseTarget, session.target)) throw new Error("Review plan base target mismatch.");
	assertPlanBudget(plan);
	const { workflow, verify } = plan.options;
	if (workflow && verify !== workflow.nodes.some((node) => node.agent === "verifier")) throw new Error("Workflow verifier provenance mismatch.");
	if (plan.classification && !sameJson(plan.classification, classifyChange(session.snapshot)))
		throw new Error("Review plan change classification mismatch.");
	if (plan.classification && plan.maxToolCalls !== undefined && plan.maxToolCalls !== scaledToolBudget(plan.classification))
		throw new Error("Review plan tool budget mismatch.");
	if (
		!sameJson(
			plan.agents.map((route) => route.id),
			expectedAgents,
		)
	)
		throw new Error("Review plan agents do not match its profile.");
	assertPlanRoutes(plan);
};

const citesIncludedSource = (session: ReviewSession, finding: FindingDraft) =>
	session.snapshot.changes.some(
		(change) =>
			(finding.side === "old" ? change.oldPath : change.newPath) === finding.file &&
			session.context?.files.includes(change.newPath ?? change.oldPath ?? ""),
	);

const assertCandidates = (session: ReviewSession, candidates: FindingDraft[]) => {
	validateFindings(session.snapshot, candidates);
	if (session.context?.entries && candidates.some((finding) => !citesIncludedSource(session, finding)))
		throw new Error("Agent candidate references an omitted source.");
	if (candidates.some((finding) => excludedPath(finding.file, session.policy.exclusions)))
		throw new Error("Agent candidate references an excluded source.");
};

const assertAgentResults = (session: ReviewSession, plan: ReviewPlan, state: Orchestration, expectedAgents: AgentId[]) => {
	if (
		!sameJson(
			state.agents.map((entry) => entry.id),
			expectedAgents,
		)
	)
		throw new Error("Agent results do not match frozen routes.");
	const overCost = plan.options.maxCostUsd !== undefined && state.estimatedCostUsd > plan.options.maxCostUsd;
	if (state.reservedTokens > plan.maxTokens || overCost) throw new Error("Persisted review exceeds its shared budget.");
	for (const result of state.agents) assertCandidates(session, result.findings);
	if (session.status === "completed" && state.agents.some((entry) => entry.status !== "completed"))
		throw new Error("Successful review has an incomplete agent.");
};

const assertFindingProvenance = (finding: Finding, plan: ReviewPlan, state: Orchestration | undefined) => {
	if (!finding.attributions || !state) throw new Error("Specialist finding is missing provenance.");
	if (new Set(finding.attributions.map((entry) => entry.agent)).size !== finding.attributions.length) throw new Error("Repeated agent attribution.");
	const key = findingKey(finding);
	const agentFound = (agent: AgentId) =>
		state.agents
			.find((entry) => entry.id === agent)
			?.findings.some((candidate) => findingKey(candidate) === key || sameRootCause(candidate, finding)) ?? false;
	if (finding.attributions.some((attribution) => attribution.agent === "verifier" || !agentFound(attribution.agent)))
		throw new Error("Finding attribution has no matching validated candidate.");
	if (finding.verified !== undefined && (!plan.options.verify || !agentFound("verifier")))
		throw new Error("Finding verification provenance mismatch.");
};

export const validateReviewProvenance = (session: ReviewSession) => {
	const { plan, orchestration: state } = session;
	if (!plan) {
		if (state || session.findings.some((finding) => finding.attributions || finding.verified))
			throw new Error("Specialist provenance requires a frozen review plan.");
		return;
	}
	const expectedAgents = plan.classification ? adaptiveAgents(plan.options, plan.classification) : plannedAgents(plan.options);
	assertPlan(plan, session, expectedAgents);
	if (session.status === "completed" && !state) throw new Error("Successful specialist review is missing agent results.");
	if (state) assertAgentResults(session, plan, state, expectedAgents);
	for (const finding of session.findings) assertFindingProvenance(finding, plan, state);
};
