import {
	type AgentId,
	adaptiveAgents,
	classifyChange,
	type ModelTarget,
	ModelTargetSchema,
	planTokenBudget,
	profileAgents,
	ReviewOptionsSchema,
	type ReviewPlan,
	type ReviewSnapshot,
	scaledToolBudget,
	validateTarget,
} from "@hunkyard/domain";

export const createReviewPlan = (target: ModelTarget, options: unknown, snapshot?: ReviewSnapshot): ReviewPlan => {
	const parsed = ReviewOptionsSchema.parse(options);
	if (parsed.workflow && parsed.verify !== parsed.workflow.nodes.some((node) => node.agent === "verifier"))
		throw new Error("verify must match the workflow verifier node.");
	const classification = snapshot ? classifyChange(snapshot) : undefined;
	const profileIds: AgentId[] = parsed.verify ? [...profileAgents[parsed.profile], "verifier"] : profileAgents[parsed.profile];
	const ids = classification ? adaptiveAgents(parsed, classification) : (parsed.workflow?.nodes.map((node) => node.agent) ?? profileIds);
	const plan: ReviewPlan = {
		options: parsed,
		baseTarget: target,
		maxTokens: planTokenBudget(target, parsed),
		...(classification ? { classification, maxToolCalls: scaledToolBudget(classification) } : {}),
		agents: ids.map((id) => ({
			id,
			target: ModelTargetSchema.parse({
				...target,
				...parsed.agentModels[id],
				privacy: target.privacy,
				cloudConsent: target.cloudConsent,
				repository: target.repository,
			}),
		})),
	};
	for (const route of plan.agents) validateTarget(route.target);
	return plan;
};
