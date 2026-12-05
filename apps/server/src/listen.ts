import { serve } from "@hono/node-server";
import type { Hono } from "hono";

export const listenOnLoopback = async (app: Hono, port: number) => {
	const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port });
	await new Promise<void>((resolve, reject) => {
		server.once("listening", resolve);
		server.once("error", reject);
	});
	return () =>
		new Promise<void>((resolve, reject) => {
			server.close((error) => (error ? reject(error) : resolve()));
			if ("closeAllConnections" in server) server.closeAllConnections();
		});
};
