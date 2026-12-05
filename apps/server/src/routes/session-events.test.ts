import { createServer } from "node:http";
import { createSqliteSessionStore } from "@hunkyard/storage";
import { createLocalModelFixture } from "@hunkyard/testing";
import { expect, test } from "vitest";
import { startServer } from "../runtime";

test("authenticated SSE replays persisted events from a cursor and diagnostics export has no source", async () => {
	const fixture = await createLocalModelFixture();
	const reservation = createServer();
	await new Promise<void>((resolve) => reservation.listen(0, "127.0.0.1", resolve));
	const address = reservation.address();
	if (!address || typeof address === "string") throw new Error("Missing API port");
	await new Promise<void>((resolve) => reservation.close(() => resolve()));
	const server = await startServer(fixture.root, address.port);
	try {
		const headers = {
			authorization: `Bearer ${server.token}`,
			origin: server.origin,
			"x-hunkyard-csrf": "1",
			"content-type": "application/json",
		};
		const first = await server.service.start();
		await server.service.execute(first.id);
		const stored = await createSqliteSessionStore(fixture.root).events(first.id, 0);
		const after = stored[2]?.cursor ?? 0;
		const controller = new AbortController();
		const response = await fetch(`${server.origin}/api/v1/sessions/${first.id}/events?after=${after}`, { headers, signal: controller.signal });
		expect(response.headers.get("content-type")).toContain("text/event-stream");
		const reader = response.body?.getReader();
		if (!reader) throw new Error("Missing stream");
		let output = "";
		try {
			while (!output.includes(`id: ${stored.at(-1)?.cursor}\n`)) {
				const chunk = await reader.read();
				if (chunk.done) break;
				output += new TextDecoder().decode(chunk.value);
			}
		} finally {
			controller.abort();
			await reader.cancel().catch(() => {});
		}
		const events = output
			.split("\n")
			.filter((line) => line.startsWith("data: "))
			.map((line) => JSON.parse(line.slice(6)) as { cursor: number });
		expect(events.map((event) => event.cursor)).toEqual(stored.filter((event) => event.cursor > after).map((event) => event.cursor));
		expect(events.map((event) => event.cursor)).not.toContain(after);
		const unauthorized = await fetch(`${server.origin}/api/v1/sessions/${first.id}/events`);
		expect(unauthorized.status).toBe(401);
		const exported = await fetch(`${server.origin}/api/v1/sessions/${first.id}/export`, {
			method: "POST",
			headers,
			body: "{}",
		});
		const diagnostic = await exported.text();
		expect(diagnostic).not.toContain("export const value");
		expect(diagnostic).not.toContain(fixture.root);
		const before = await server.service.get(first.id);
		const rerun = await fetch(`${server.origin}/api/v1/sessions/${first.id}/runs`, {
			method: "POST",
			headers,
			body: JSON.stringify({ revision: before?.revision, recapture: false }),
		});
		expect(rerun.status).toBe(202);
		await server.service.execute(first.id);
		expect(await server.service.runs(first.id)).toHaveLength(2);
	} finally {
		await server.close();
		await fixture.dispose();
	}
}, 15000);
