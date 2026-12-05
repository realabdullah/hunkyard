import { isHostedProvider, type Orchestration, type ReviewPlan } from "@hunkyard/domain";

type Route = ReviewPlan["agents"][number];

const requestCost = (state: Orchestration, plan: ReviewPlan, route: Route, input: number, output: number) => {
	if (!isHostedProvider(route.target.provider)) return 0;
	const price = plan.options.prices[route.id];
	if (price) return (input * price.inputPerMillion + output * price.outputPerMillion) / 1000000;
	state.costComplete = false;
	if (plan.options.maxCostUsd !== undefined) throw new Error("A hosted cost cap requires explicit input/output pricing for every hosted agent.");
	return 0;
};

export const reserveSharedBudget =
	(state: Orchestration, plan: ReviewPlan, route: Route, deadline: AbortSignal) => (input: number, output: number) => {
		deadline.throwIfAborted();
		const cost = requestCost(state, plan, route, input, output);
		const needed = state.reservedTokens + input + output;
		if (needed > plan.maxTokens)
			throw new Error(
				`Shared review token budget exhausted before another model request: it needs ${needed} of ${plan.maxTokens}. Raise Total review budget in Models & privacy.`,
			);
		if (plan.options.maxCostUsd !== undefined && state.estimatedCostUsd + cost > plan.options.maxCostUsd)
			throw new Error("Shared review cost budget exhausted before another model request.");
		state.reservedTokens += input + output;
		state.estimatedCostUsd += cost;
	};

export const recordReportedUsage = (state: Orchestration) => (input: number | undefined, output: number | undefined) => {
	state.usageComplete &&= input !== undefined && output !== undefined;
	state.reportedInputTokens += input ?? 0;
	state.reportedOutputTokens += output ?? 0;
};
