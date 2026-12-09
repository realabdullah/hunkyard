import { z } from "zod";
import { ChangeClassificationSchema } from "./change-classifier";
import { ModelConfigSchema, ModelTargetSchema } from "./model-config";

export const AgentIdSchema = z.enum([
	"correctness",
	"security",
	"frontend",
	"architecture",
	"testing",
	"data",
	"infrastructure",
	"api",
	"concurrency",
	"dependencies",
	"verifier",
]);
export type AgentId = z.infer<typeof AgentIdSchema>;
export const profileAgents: Record<"quick" | "standard" | "deep", AgentId[]> = {
	quick: ["correctness"],
	standard: ["correctness", "security", "frontend"],
	deep: ["correctness", "security", "frontend", "architecture", "testing"],
};
export const profileTokenBudgets = { quick: 40000, standard: 120000, deep: 240000 };

export const planTokenBudget = (
	target: { maxReviewTokens?: number | undefined },
	options: { profile: keyof typeof profileTokenBudgets; tokenBudget?: number | undefined },
) => {
	if (options.tokenBudget === undefined) return target.maxReviewTokens ?? profileTokenBudgets[options.profile];
	return Math.min(target.maxReviewTokens ?? options.tokenBudget, options.tokenBudget);
};

type WorkflowNode = { agent: AgentId; after: AgentId[] };

const dependencyErrors = (nodes: WorkflowNode[], dependencies: Map<AgentId, AgentId[]>): string[] => {
	const errors: string[] = [];
	const visiting = new Set<AgentId>();
	const done = new Set<AgentId>();
	const visit = (id: AgentId) => {
		if (visiting.has(id)) {
			errors.push("Workflow contains a cycle.");
			return;
		}
		if (done.has(id)) return;
		visiting.add(id);
		for (const dependency of dependencies.get(id) ?? []) {
			if (!dependencies.has(dependency)) errors.push("Workflow dependency is missing.");
			else if (dependency === "verifier") errors.push("Verifier must be terminal.");
			else visit(dependency);
		}
		visiting.delete(id);
		done.add(id);
	};
	for (const node of nodes) {
		if (new Set(node.after).size !== node.after.length) errors.push("Duplicate dependency.");
		visit(node.agent);
	}
	return errors;
};

const workflowErrors = (nodes: WorkflowNode[]): string[] => {
	const dependencies = new Map(nodes.map((node) => [node.agent, node.after]));
	const specialists = nodes.filter((node) => node.agent !== "verifier");
	const verifierAfter = dependencies.get("verifier");
	const errors: string[] = [];
	if (dependencies.size !== nodes.length) errors.push("Each agent can appear only once.");
	if (!specialists.length) errors.push("A workflow requires a specialist.");
	errors.push(...dependencyErrors(nodes, dependencies));
	if (verifierAfter && specialists.some((node) => !verifierAfter.includes(node.agent))) errors.push("Verifier must depend on every specialist.");
	return errors;
};

export const WorkflowSchema = z
	.object({
		version: z.literal(1),
		nodes: z
			.array(z.object({ agent: AgentIdSchema, after: z.array(AgentIdSchema).max(10).default([]) }).strict())
			.min(1)
			.max(11),
	})
	.strict()
	.superRefine((graph, ctx) => {
		for (const message of workflowErrors(graph.nodes)) ctx.addIssue({ code: "custom", message });
	});

export const ReviewOptionsObjectSchema = z
	.object({
		profile: z.enum(["quick", "standard", "deep"]).default("quick"),
		workflow: WorkflowSchema.optional(),
		verify: z.boolean().optional(),
		priority: z.enum(["interactive", "background"]).default("interactive"),
		concurrency: z.number().int().min(1).max(8).default(1),
		retries: z.number().int().min(0).max(2).default(0),
		tokenBudget: z.number().int().min(512).max(4000000).optional(),
		maxCostUsd: z.number().finite().nonnegative().optional(),
		agentModels: z.partialRecord(AgentIdSchema, ModelConfigSchema.partial().omit({ privacy: true }).strict()).default({}),
		prices: z
			.partialRecord(
				AgentIdSchema,
				z.object({ inputPerMillion: z.number().finite().nonnegative(), outputPerMillion: z.number().finite().nonnegative() }).strict(),
			)
			.default({}),
	})
	.strict();

export const ReviewOptionsSchema = ReviewOptionsObjectSchema.transform((options) => ({
	...options,
	// Standard and deep enable verification by default unless a custom workflow or explicit flag overrides it.
	verify: options.verify ?? (!options.workflow && options.profile !== "quick"),
}));
export type ReviewOptions = z.infer<typeof ReviewOptionsSchema>;

export const ReviewPlanSchema = z.object({
	options: ReviewOptionsSchema,
	baseTarget: ModelTargetSchema,
	agents: z
		.array(z.object({ id: AgentIdSchema, target: ModelTargetSchema }))
		.min(1)
		.max(11),
	maxTokens: z.number().int().positive(),
	classification: ChangeClassificationSchema.optional(),
	maxToolCalls: z.number().int().min(1).max(12).optional(),
});
export type ReviewPlan = z.infer<typeof ReviewPlanSchema>;
