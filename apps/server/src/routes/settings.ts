import { ModelConfigSchema, SecretRequestSchema } from "@hunkyard/domain";
import { problem, readBody } from "../http";
import { type ApiRoute, apiRoute } from "./api";

export const settingsRoutes: ApiRoute[] = [
	apiRoute("GET", "/api/v1/health", async (c, { target, workspaceName }) =>
		c.json({ ok: true, target: await target(), name: workspaceName ?? null }),
	),
	apiRoute("POST", "/api/v1/config", async (c, { configure }) => {
		const body: unknown = await c.req.json();
		if (!body || typeof body !== "object" || !("model" in body)) return problem(c, 400, "Expected model configuration");
		const allowCloud = "allowCloud" in body ? body.allowCloud : undefined;
		if (allowCloud !== undefined && typeof allowCloud !== "boolean") return problem(c, 400, "Invalid consent");
		return c.json(await configure(ModelConfigSchema.parse(body.model), allowCloud));
	}),
	apiRoute("POST", "/api/v1/config/secret", async (c, { secret }) => {
		if (!secret) return problem(c, 400, "Private secret storage unavailable");
		const input = await readBody(c, SecretRequestSchema);
		await secret(input.provider, input.secret);
		return c.json({ stored: input.secret !== null });
	}),
];
