import { RevisionRequestSchema } from "@hunkyard/domain";
import { problem, readBody } from "../http";
import { type ApiRoute, apiRoute } from "./api";
import { streamMessage } from "./message-stream";

export const interactionRoutes: ApiRoute[] = [
	apiRoute("GET", "/api/v1/sessions/:id/interaction", async (c, { service }) => c.json(await service.interaction.read(c.req.param("id")))),
	apiRoute("POST", "/api/v1/sessions/:id/findings/:findingId/dismiss", async (c, { service }) => {
		const body = await readBody(c, RevisionRequestSchema);
		const session = await service.dismiss(c.req.param("id"), c.req.param("findingId"), body.revision);
		if (!session) return problem(c, 404, "Finding not found");
		return c.json(session);
	}),
	apiRoute("POST", "/api/v1/sessions/:id/findings/:findingId/status", async (c, { service }) =>
		c.json(await service.interaction.transition(c.req.param("id"), c.req.param("findingId"), await c.req.json())),
	),
	apiRoute("POST", "/api/v1/sessions/:id/rule-suggestions", async (c, { service }) => {
		const input = await readBody(c, RevisionRequestSchema);
		return c.json(await service.interaction.suggestRule(c.req.param("id"), input.revision));
	}),
	apiRoute("POST", "/api/v1/sessions/:id/rule-suggestions/:ruleId", async (c, { service }) =>
		c.json(await service.interaction.decideRule(c.req.param("id"), c.req.param("ruleId"), await c.req.json())),
	),
	apiRoute("POST", "/api/v1/sessions/:id/messages", async (c, { service }) =>
		c.json(await service.interaction.message(c.req.param("id"), await c.req.json())),
	),
	apiRoute("POST", "/api/v1/sessions/:id/messages/stream", streamMessage),
	apiRoute("POST", "/api/v1/sessions/:id/messages/:messageId/reaction", async (c, { service }) =>
		c.json(await service.interaction.react(c.req.param("id"), c.req.param("messageId"), await c.req.json())),
	),
	apiRoute("POST", "/api/v1/sessions/:id/walkthrough", async (c, { service }) =>
		c.json(await service.interaction.walkthrough(c.req.param("id"), await c.req.json())),
	),
];
