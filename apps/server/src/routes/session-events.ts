import type { Context, Env } from "hono";
import { type SSEStreamingApi, streamSSE } from "hono/streaming";
import { problem } from "../http";
import type { Api } from "./api";

const eventCursor = (c: Context) => {
	const supplied = c.req.header("last-event-id") ?? c.req.query("after") ?? "0";
	if (!/^\d+$/.test(supplied) || !Number.isSafeInteger(Number(supplied))) return undefined;
	return Number(supplied);
};

const writeEvents = async (stream: SSEStreamingApi, service: Api["service"], sessionId: string, after: number) => {
	let cursor = after;
	for (const event of await service.events(sessionId, cursor)) {
		await stream.writeSSE({ id: String(event.cursor), event: "review", data: JSON.stringify(event) });
		cursor = event.cursor;
	}
	return cursor;
};

export const streamSessionEvents = async (c: Context<Env, "/api/v1/sessions/:id/events">, { service }: Api) => {
	const sessionId = c.req.param("id");
	if (!(await service.get(sessionId))) return problem(c, 404, "Session not found");
	const after = eventCursor(c);
	if (after === undefined) return problem(c, 400, "Expected a nonnegative event cursor");
	c.header("X-Accel-Buffering", "no");
	return streamSSE(c, async (stream) => {
		let cursor = after;
		let ticks = 0;
		await stream.write(": connected\n\n");
		while (!stream.aborted) {
			cursor = await writeEvents(stream, service, sessionId, cursor);
			if (!(await service.get(sessionId))) break;
			ticks += 1;
			if (ticks % 15 === 0) await stream.write(": keepalive\n\n");
			await stream.sleep(1000);
		}
	});
};
