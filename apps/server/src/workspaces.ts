import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { recordWorkspace } from "@hunkyard/context";
import { type Context, Hono } from "hono";
import { hasBearerToken, mountRoutes, problem, type Refusal, setSecurityHeaders } from "./http";
import { listenOnLoopback } from "./listen";
import { startServer } from "./runtime";
import { repositoryOf, workspaceRoutes } from "./workspace-routes";

type Workspace = Awaited<ReturnType<typeof startServer>>;

const freePort = () =>
	new Promise<number>((resolvePort, reject) => {
		const probe = createServer();
		probe.once("error", reject);
		probe.listen(0, "127.0.0.1", () => {
			const address = probe.address();
			probe.close(() => (typeof address === "object" && address ? resolvePort(address.port) : reject(new Error("No free port."))));
		});
	});

const launcherRefusal = (c: Context, origin: string, token: string): Refusal | undefined => {
	if (c.req.header("host") !== new URL(origin).host) return { status: 403, title: "Host not allowed" };
	if (!c.req.path.startsWith("/api/")) return undefined;
	if (!hasBearerToken(c, token)) return { status: 401, title: "API authorization required" };
	if (c.req.method === "GET") return undefined;
	if (c.req.header("origin") !== origin || c.req.header("x-hunkyard-csrf") !== "1")
		return { status: 403, title: "Mutation requires exact Origin and CSRF header" };
	return undefined;
};

/** Starts the launcher used outside a repository: each opened clone gets its own workspace server, history, lease and token. */
export const startWorkspaces = async (port: number) => {
	const token = randomBytes(32).toString("hex");
	const origin = `http://127.0.0.1:${port}`;
	const workspaces = new Map<string, Workspace>();
	const open = async (root: string, pullRequest?: string) => {
		const workspace = workspaces.get(root) ?? (await startServer(root, await freePort()));
		workspaces.set(root, workspace);
		await recordWorkspace(root, await repositoryOf(root));
		const link = pullRequest ? `&pr=${encodeURIComponent(pullRequest)}` : "";
		return `${workspace.origin}/#token=${workspace.token}${link}`;
	};
	const app = new Hono();
	app.use("*", async (c, next) => {
		setSecurityHeaders(c);
		const refusal = launcherRefusal(c, origin, token);
		if (refusal) return problem(c, refusal.status, refusal.title);
		await next();
	});
	app.onError((error, c) => problem(c, 400, error.message));
	mountRoutes(app, workspaceRoutes, { open });
	const close = await listenOnLoopback(app, port);
	return {
		token,
		origin,
		close: async () => {
			await Promise.all([...workspaces.values()].map((workspace) => workspace.close()));
			await close();
		},
	};
};
