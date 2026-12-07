import { ApiError, unauthorizedEvent } from "./client";
import { currentToken, setToken } from "./token";

const maxBuffer = 1_000_000;

/** Opens a server-sent event stream on the local server, with the same token and CSRF header as every other call. */
export const openStream = async (path: string, signal: AbortSignal, body?: unknown) => {
	const response = await fetch(`/api/v1${path}`, {
		method: body === undefined ? "GET" : "POST",
		headers: { authorization: `Bearer ${currentToken()}`, "x-hunkyard-csrf": "1", "content-type": "application/json" },
		body: body === undefined ? null : JSON.stringify(body),
		signal,
	});
	if (response.status === 401) {
		setToken("");
		window.dispatchEvent(new Event(unauthorizedEvent));
	}
	if (!response.ok || !response.body) {
		const problem: unknown = await response.json().catch(() => undefined);
		const title = problem && typeof problem === "object" && "title" in problem && typeof problem.title === "string" ? problem.title : undefined;
		throw new ApiError(response.status, title ?? `Request failed (${response.status})`);
	}
	return response.body;
};

const frameOf = (block: string) => {
	const lines = block.split(/\r?\n/);
	const data = lines
		.filter((line) => line.startsWith("data:"))
		.map((line) => line.slice(5).trimStart())
		.join("\n");
	const event =
		lines
			.find((line) => line.startsWith("event:"))
			?.slice(6)
			.trim() ?? "message";
	return data ? { event, data } : null;
};

/** Splits a server-sent event body into `{ event, data }` frames; comment lines are skipped. */
export async function* sseFrames(body: ReadableStream<Uint8Array>) {
	const reader = body.getReader();
	const decoder = new TextDecoder();
	let buffer = "";
	try {
		while (true) {
			const chunk = await reader.read();
			if (chunk.done) return;
			buffer += decoder.decode(chunk.value, { stream: true });
			if (buffer.length > maxBuffer) throw new Error("Server event too large");
			let boundary = buffer.match(/\r?\n\r?\n/);
			while (boundary?.index !== undefined) {
				const frame = frameOf(buffer.slice(0, boundary.index));
				buffer = buffer.slice(boundary.index + boundary[0].length);
				if (frame) yield frame;
				boundary = buffer.match(/\r?\n\r?\n/);
			}
		}
	} finally {
		await reader.cancel().catch(() => {});
		reader.releaseLock();
	}
}
