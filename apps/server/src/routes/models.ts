import { ModelListRequestSchema } from "@hunkyard/domain";
import { problem, readBody } from "../http";
import { type ApiRoute, apiRoute } from "./api";

export const modelRoutes: ApiRoute[] = [
	apiRoute("GET", "/api/v1/models", async (c, { target }) => c.json({ target: await target() })),
	apiRoute("POST", "/api/v1/models/probe", async (c, { probe }) => c.json(await probe())),
	apiRoute("POST", "/api/v1/models/list", async (c, { listModels }) => {
		if (!listModels) return problem(c, 400, "Model listing unavailable");
		return c.json({ models: await listModels(await readBody(c, ModelListRequestSchema)) });
	}),
	apiRoute("POST", "/api/v1/models/capabilities", async (c, { probeCapabilities }) => {
		if (!probeCapabilities) return problem(c, 400, "Capability probing unavailable");
		return c.json(await probeCapabilities());
	}),
];
