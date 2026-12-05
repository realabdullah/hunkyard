import { type ApiRoute, apiRoute } from "./api";

export const patchRoutes: ApiRoute[] = [
	apiRoute("POST", "/api/v1/sessions/:id/patches/draft", async (c, { service }) =>
		c.json(await service.interaction.draftPatch(c.req.param("id"), await c.req.json())),
	),
	apiRoute("POST", "/api/v1/sessions/:id/patches", async (c, { service }) =>
		c.json(await service.interaction.propose(c.req.param("id"), await c.req.json())),
	),
	apiRoute("POST", "/api/v1/sessions/:id/patches/:patchId/approve", async (c, { service }) =>
		c.json(await service.interaction.approve(c.req.param("id"), c.req.param("patchId"), await c.req.json())),
	),
	apiRoute("POST", "/api/v1/sessions/:id/patches/:patchId/apply", async (c, { service }) =>
		c.json(await service.interaction.apply(c.req.param("id"), c.req.param("patchId"), await c.req.json())),
	),
	apiRoute("GET", "/api/v1/sessions/:id/patches/:patchId/effects", async (c, { service }) => {
		const isolated = c.req.query("isolated") === "true";
		return c.json({ description: await service.interaction.patchEffects(c.req.param("id"), c.req.param("patchId"), isolated) });
	}),
];
