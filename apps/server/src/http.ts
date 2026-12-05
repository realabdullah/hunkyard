import { timingSafeEqual } from "node:crypto";
import type { Context, Env, Hono } from "hono";

type ProblemStatus = 400 | 401 | 403 | 404 | 409 | 413;
export type Refusal = { status: ProblemStatus; title: string };

type Method = "GET" | "POST" | "DELETE";
type Handler<Deps, Path extends string> = (c: Context<Env, Path>, deps: Deps) => Response | Promise<Response>;
export type Route<Deps> = { method: Method; path: string; handler: Handler<Deps, `/${string}`> };

/** Builds a route whose handler sees the path parameters named in `path`. */
export const routeFor =
	<Deps>() =>
	<Path extends string>(method: Method, path: Path, handler: Handler<Deps, Path>): Route<Deps> => ({ method, path, handler });

export const problem = (c: Context, status: ProblemStatus, title: string) =>
	c.json({ type: "about:blank", title, status, requestId: c.res.headers.get("X-Request-ID") }, status, {
		"Content-Type": "application/problem+json",
	});

export const errorStatus = (message: string) => (message.includes("revision conflict") ? 409 : 400);

export const setSecurityHeaders = (c: Context) => {
	c.header("Cache-Control", "no-store");
	c.header("X-Content-Type-Options", "nosniff");
	c.header("Referrer-Policy", "no-referrer");
	c.header("X-Frame-Options", "DENY");
};

export const hasBearerToken = (c: Context, token: string) => {
	const authorization = c.req.header("authorization") ?? "";
	const supplied = Buffer.from(authorization.startsWith("Bearer ") ? authorization.slice(7) : "");
	const expected = Buffer.from(token);
	return supplied.length === expected.length && timingSafeEqual(supplied, expected);
};

export const readBody = async <Body>(c: Context, schema: { parse: (value: unknown) => Body }) => schema.parse(await c.req.json());

export const mountRoutes = <Deps>(app: Hono, routes: Route<Deps>[], deps: Deps) => {
	for (const route of routes) app.on(route.method, route.path, (c) => route.handler(c, deps));
};
