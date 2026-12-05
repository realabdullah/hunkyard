import { ExportRequestSchema, RetentionRequestSchema, RevisionRequestSchema } from "@hunkyard/domain";
import { problem, readBody } from "../http";
import { type ApiRoute, apiRoute } from "./api";
import { streamSessionEvents } from "./session-events";

export const sessionRoutes: ApiRoute[] = [
	apiRoute("GET", "/api/v1/sessions", async (c, { service }) => {
		const sessions = await service.list();
		return c.json(
			sessions.map((session) => {
				const { files, scope, pullRequest } = session.snapshot;
				const snapshot = pullRequest ? { files, scope, pullRequest: { number: pullRequest.number, title: pullRequest.title } } : { files, scope };
				return {
					id: session.id,
					revision: session.revision,
					status: session.status,
					target: session.target,
					createdAt: session.createdAt,
					snapshot,
					findingCount: session.findings.length,
				};
			}),
		);
	}),
	apiRoute("GET", "/api/v1/sessions/:id", async (c, { service }) => {
		const session = await service.get(c.req.param("id"));
		if (!session) return problem(c, 404, "Session not found");
		return c.json(session);
	}),
	apiRoute("GET", "/api/v1/sessions/:id/runs", async (c, { service }) => {
		if (!(await service.get(c.req.param("id")))) return problem(c, 404, "Session not found");
		return c.json(await service.runs(c.req.param("id")));
	}),
	apiRoute("GET", "/api/v1/sessions/:id/snapshots", async (c, { service }) => {
		if (!(await service.get(c.req.param("id")))) return problem(c, 404, "Session not found");
		return c.json(await service.snapshots(c.req.param("id")));
	}),
	apiRoute("GET", "/api/v1/sessions/:id/events", streamSessionEvents),
	apiRoute("POST", "/api/v1/sessions/:id/export", async (c, { service }) => {
		const input = await readBody(c, ExportRequestSchema);
		if (!(await service.get(c.req.param("id")))) return problem(c, 404, "Session not found");
		return c.json(await service.export(c.req.param("id"), !input.includeSource));
	}),
	apiRoute("DELETE", "/api/v1/sessions/:id", async (c, { service }) => {
		const input = await readBody(c, RevisionRequestSchema);
		if (!(await service.delete(c.req.param("id"), input.revision))) return problem(c, 404, "Session not found");
		return c.json({ deleted: true });
	}),
	apiRoute("GET", "/api/v1/storage", async (c, { service }) => c.json(await service.usage())),
	apiRoute("POST", "/api/v1/retention", async (c, { service }) =>
		c.json({ deleted: await service.prune(await readBody(c, RetentionRequestSchema)) }),
	),
];
