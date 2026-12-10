import { PullRequestRefreshSchema, PullRequestRequestSchema, ReviewOptionsSchema } from "@hunkyard/domain";
import { problem, readBody } from "../http";
import { type ApiRoute, apiRoute } from "./api";

export const pullRequestRoutes: ApiRoute[] = [
	apiRoute("GET", "/api/v1/github/repository", async (c, { service }) => c.json({ repository: await service.github.repository() })),
	apiRoute("POST", "/api/v1/github/reviews", async (c, { service, launch }) => {
		const { review, ...input } = await readBody(c, PullRequestRequestSchema.extend({ review: ReviewOptionsSchema.optional() }));
		const session = await service.startPullRequest(input, review);
		launch(session.id);
		return c.json(session, 202);
	}),
	apiRoute("POST", "/api/v1/sessions/:id/github/refresh", async (c, { service, launch }) => {
		const input = await readBody(c, PullRequestRefreshSchema.extend({ review: ReviewOptionsSchema.optional() }));
		await service.github.context(c.req.param("id"));
		const session = await service.rerun(c.req.param("id"), input.revision, {
			recapture: true,
			allowGitHub: input.allowGitHub,
			review: input.review,
		});
		if (!session) return problem(c, 404, "Session not found");
		launch(session.id);
		return c.json(session, 202);
	}),
	apiRoute("POST", "/api/v1/sessions/:id/github/previews", async (c, { service }) =>
		c.json(await service.github.preview(c.req.param("id"), await c.req.json())),
	),
	apiRoute("POST", "/api/v1/sessions/:id/github/publications/:publicationId", async (c, { service }) =>
		c.json(await service.github.publish(c.req.param("id"), c.req.param("publicationId"), await c.req.json())),
	),
];
