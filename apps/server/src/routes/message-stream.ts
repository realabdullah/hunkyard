import type { Context, Env } from "hono";
import { streamSSE } from "hono/streaming";
import { errorStatus } from "../http";
import type { Api } from "./api";

// Same contract as /messages, but answer text arrives as `delta` events; `done` carries the saved interaction and `error` the problem title.
export const streamMessage = async (c: Context<Env, "/api/v1/sessions/:id/messages/stream">, { service }: Api) => {
	const sessionId = c.req.param("id");
	const body: unknown = await c.req.json();
	c.header("X-Accel-Buffering", "no");
	return streamSSE(c, async (stream) => {
		// A closed connection is the client's Stop: cancel the model call too.
		const cancel = new AbortController();
		stream.onAbort(() => cancel.abort());
		let writes = Promise.resolve();
		const send = (event: "delta" | "done" | "error", data: unknown) => {
			writes = writes.then(() => stream.writeSSE({ event, data: JSON.stringify(data) })).catch(() => {});
		};
		try {
			const state = await service.interaction.message(sessionId, body, (text) => send("delta", { text }), cancel.signal);
			send("done", state);
		} catch (error) {
			const title = error instanceof Error ? error.message : "Request failed";
			send("error", { title, status: errorStatus(title) });
		}
		await writes;
	});
};
