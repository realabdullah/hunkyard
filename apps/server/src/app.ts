import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { errorStatus, hasBearerToken, mountRoutes, problem, type Refusal, setSecurityHeaders } from "./http";
import { type ApiDependencies, launchReview } from "./routes/api";
import { interactionRoutes } from "./routes/interactions";
import { modelRoutes } from "./routes/models";
import { patchRoutes } from "./routes/patches";
import { pullRequestRoutes } from "./routes/pull-requests";
import { reviewRoutes } from "./routes/reviews";
import { sessionRoutes } from "./routes/sessions";
import { settingsRoutes } from "./routes/settings";

const devHost = "127.0.0.1:5173";
const devOrigin = `http://${devHost}`;
const maxBodyBytes = 64_000;

const apiRefusal = (c: Context, deps: ApiDependencies): Refusal | undefined => {
	const host = c.req.header("host");
	if (host !== new URL(deps.origin).host && host !== devHost) return { status: 403, title: "Host not allowed" };
	if (!c.req.path.startsWith("/api/")) return undefined;
	if (!hasBearerToken(c, deps.token)) return { status: 401, title: "API authorization required" };
	const origin = c.req.header("origin");
	if (origin && origin !== deps.origin && origin !== devOrigin) return { status: 403, title: "Origin not allowed" };
	if (["GET", "HEAD"].includes(c.req.method)) return undefined;
	if (!origin || c.req.header("x-hunkyard-csrf") !== "1") return { status: 403, title: "Mutation requires exact Origin and CSRF header" };
	if (Number(c.req.header("content-length") ?? 0) > maxBodyBytes) return { status: 413, title: "Request too large" };
	return undefined;
};

export const createApi = (deps: ApiDependencies) => {
	const app = new Hono();
	app.use("*", async (c, next) => {
		setSecurityHeaders(c);
		c.header("X-Request-ID", globalThis.crypto.randomUUID());
		const refusal = apiRefusal(c, deps);
		if (refusal) return problem(c, refusal.status, refusal.title);
		await next();
	});
	app.use("/api/*", bodyLimit({ maxSize: maxBodyBytes, onError: (c) => problem(c, 413, "Request too large") }));
	app.onError((error, c) => problem(c, errorStatus(error.message), error.message));
	const api = { ...deps, launch: launchReview(deps.service) };
	for (const routes of [reviewRoutes, sessionRoutes, interactionRoutes, patchRoutes, pullRequestRoutes, settingsRoutes, modelRoutes])
		mountRoutes(app, routes, api);
	app.notFound((c) => problem(c, 404, "Not found"));
	return app;
};
