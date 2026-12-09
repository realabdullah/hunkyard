import { AgentIdSchema, type ReviewOptions, ReviewOptionsObjectSchema, ReviewOptionsSchema } from "@hunkyard/domain";
import type { CliArgs } from "./args";

const optionFlags = {
	profile: { flag: "--profile", read: String },
	priority: { flag: "--priority", read: String },
	concurrency: { flag: "--agent-concurrency", read: Number },
	retries: { flag: "--retries", read: Number },
	tokenBudget: { flag: "--token-budget", read: Number },
	maxCostUsd: { flag: "--max-cost-usd", read: Number },
};

const agentModelsFromArgs = (args: CliArgs, agentModels: ReviewOptions["agentModels"]) => {
	const models = { ...agentModels };
	for (const assignment of args.values("--agent-model")) {
		const split = assignment.indexOf("=");
		if (split < 1 || split === assignment.length - 1) throw new Error("Expected --agent-model AGENT=MODEL.");
		const id = AgentIdSchema.parse(assignment.slice(0, split));
		models[id] = { ...models[id], model: assignment.slice(split + 1) };
	}
	return models;
};

const flagOptions = ({ has, value }: CliArgs) => {
	const given = Object.entries(optionFlags).flatMap(([key, { flag, read }]) => {
		const raw = value(flag);
		return raw ? [[key, read(raw)]] : [];
	});
	return { ...Object.fromEntries(given), ...(has("--verify") ? { verify: true } : {}) };
};

export const reviewOptionsFromArgs = (args: CliArgs, defaults: ReviewOptions): ReviewOptions => {
	const json = args.value("--review-options");
	const overrides = json ? ReviewOptionsObjectSchema.partial().parse(JSON.parse(json)) : {};
	const agentModels = agentModelsFromArgs(args, { ...defaults.agentModels, ...overrides.agentModels });
	return ReviewOptionsSchema.parse({ ...defaults, ...overrides, agentModels, ...flagOptions(args) });
};
