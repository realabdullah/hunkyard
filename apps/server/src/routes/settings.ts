import { ConfigUpdateRequestSchema, LearnedRuleActionSchema, SecretRequestSchema } from "@hunkyard/domain";
import { problem, readBody } from "../http";
import { type ApiRoute, apiRoute } from "./api";

export const settingsRoutes: ApiRoute[] = [
	apiRoute("GET", "/api/v1/health", async (c, { target, workspaceName }) =>
		c.json({ ok: true, target: await target(), name: workspaceName ?? null }),
	),
	apiRoute("GET", "/api/v1/policy", async (c, { policy }) => {
		if (!policy) return problem(c, 404, "Policy inspection unavailable");
		return c.json(await policy());
	}),
	apiRoute("GET", "/api/v1/learned-rules", async (c, { learnedRules }) => {
		if (!learnedRules) return problem(c, 404, "Learned rules unavailable");
		return c.json(await learnedRules());
	}),
	apiRoute("POST", "/api/v1/learned-rules", async (c, { decideLearnedRule }) => {
		if (!decideLearnedRule) return problem(c, 404, "Learned rules unavailable");
		return c.json(await decideLearnedRule(await readBody(c, LearnedRuleActionSchema)));
	}),
	apiRoute("POST", "/api/v1/config", async (c, { configure }) => {
		const input = await readBody(c, ConfigUpdateRequestSchema);
		const extra = input.review !== undefined || input.rules !== undefined ? { review: input.review, rules: input.rules } : undefined;
		return c.json(await configure(input.model, input.allowCloud, extra));
	}),
	apiRoute("POST", "/api/v1/config/secret", async (c, { secret }) => {
		if (!secret) return problem(c, 400, "Private secret storage unavailable");
		const input = await readBody(c, SecretRequestSchema);
		await secret(input.provider, input.secret);
		return c.json({ stored: input.secret !== null });
	}),
];
