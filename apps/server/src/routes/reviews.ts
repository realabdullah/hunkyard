import { CaptureRequestSchema, ReviewOptionsSchema, RunRequestSchema, StartReviewSchema } from "@hunkyard/domain";
import type { Context } from "hono";
import { problem, readBody } from "../http";
import { type ApiRoute, apiRoute } from "./api";

const readOptionalJson = async (c: Context): Promise<unknown> => {
	const body = await c.req.text();
	return body ? JSON.parse(body) : {};
};

const hasScope = (value: unknown) => typeof value === "object" && value !== null && "scope" in value;

export const reviewRoutes: ApiRoute[] = [
	apiRoute("GET", "/api/v1/review-plan", async (c, { service }) => c.json(await service.plan())),
	apiRoute("POST", "/api/v1/review-plan", async (c, { service }) => c.json(await service.plan(await readBody(c, ReviewOptionsSchema)))),
	apiRoute("POST", "/api/v1/sessions", async (c, { service, launch }) => {
		const value = await readOptionalJson(c);
		const input = hasScope(value) ? StartReviewSchema.parse(value) : { scope: CaptureRequestSchema.parse(value), review: undefined };
		const session = await service.start(input.scope, input.review);
		launch(session.id);
		return c.json(session, 202);
	}),
	apiRoute("POST", "/api/v1/sessions/walkthrough", async (c, { service }) => {
		const value = await readOptionalJson(c);
		const scope = hasScope(value) ? StartReviewSchema.parse(value).scope : CaptureRequestSchema.parse(value);
		return c.json(await service.walk(scope), 201);
	}),
	apiRoute("POST", "/api/v1/sessions/:id/runs", async (c, { service, launch }) => {
		const input = await readBody(c, RunRequestSchema);
		const session = await service.rerun(c.req.param("id"), input.revision, {
			recapture: input.recapture,
			review: input.review,
			paths: input.paths,
		});
		if (!session) return problem(c, 404, "Session not found");
		launch(session.id);
		return c.json(session, 202);
	}),
	apiRoute("POST", "/api/v1/sessions/:id/cancel", async (c, { service }) => {
		const session = await service.cancel(c.req.param("id"));
		if (!session) return problem(c, 404, "Session not found");
		return c.json(session);
	}),
];
