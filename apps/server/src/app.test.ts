import { createReviewService } from "@hunkyard/core";
import { createFileSessionStore } from "@hunkyard/storage";
import { stagedFinding, withStagedChange } from "@hunkyard/testing";
import { expect, test } from "vitest";
import { createApi } from "./app";

test("Hono requires auth, exact Host/Origin and CSRF; authorized local flow captures and completes", async () => {
	await withStagedChange(async ({ root, snapshot, target, policy }) => {
		const service = createReviewService({
			root,
			store: createFileSessionStore(root),
			captureStaged: async () => snapshot,
			resolvePolicy: async () => policy,
			loadTarget: async () => target,
			agent: { review: async () => [stagedFinding] },
		});
		const token = "fixture-token";
		const origin = "http://127.0.0.1:4317";
		const app = createApi({
			service,
			token,
			origin,
			target: async () => target,
			configure: async () => target,
			probe: async () => ({ ready: true }),
		});
		const headers = {
			host: "127.0.0.1:4317",
			authorization: `Bearer ${token}`,
			origin,
			"x-hunkyard-csrf": "1",
		};
		expect((await app.request(`${origin}/api/v1/sessions`, { headers: { host: headers.host } })).status).toBe(401);
		expect(
			(
				await app.request(`${origin}/api/v1/sessions`, {
					headers: { ...headers, host: "evil.test" },
				})
			).status,
		).toBe(403);
		expect(
			(
				await app.request(`${origin}/api/v1/sessions`, {
					method: "POST",
					headers: { ...headers, origin: "https://evil.test" },
				})
			).status,
		).toBe(403);
		expect(
			(
				await app.request(`${origin}/api/v1/sessions`, {
					method: "POST",
					headers: { ...headers, "x-hunkyard-csrf": "0" },
				})
			).status,
		).toBe(403);
		const response = await app.request(`${origin}/api/v1/sessions`, { method: "POST", headers });
		expect(response.status).toBe(202);
		const session = (await response.json()) as { id: string };
		// Wait for the independently persisted execution, without issuing model requests twice.
		await expect.poll(async () => (await service.get(session.id))?.status).toBe("completed");
		const result = await app.request(`${origin}/api/v1/sessions/${session.id}`, { headers });
		expect(result.status).toBe(200);
		expect(((await result.json()) as { findings: unknown[] }).findings).toHaveLength(1);
	});
});

test("API rejects oversized mutation bodies and Unicode authorization without runtime errors", async () => {
	await withStagedChange(async ({ root, snapshot, target, policy }) => {
		const service = createReviewService({
			root,
			store: createFileSessionStore(root),
			captureStaged: async () => snapshot,
			resolvePolicy: async () => policy,
			loadTarget: async () => target,
			agent: { review: async () => [] },
		});
		const origin = "http://127.0.0.1:4317";
		const app = createApi({
			service,
			token: "fixture-token",
			origin,
			target: async () => target,
			configure: async () => target,
			probe: async () => ({ ready: true }),
		});
		const headers = {
			host: "127.0.0.1:4317",
			authorization: "Bearer fixture-token",
			origin,
			"x-hunkyard-csrf": "1",
			"content-type": "application/json",
		};
		expect(
			(
				await app.request(`${origin}/api/v1/config`, {
					method: "POST",
					headers,
					body: "x".repeat(65_000),
				})
			).status,
		).toBe(413);
		expect(
			(
				await app.request(`${origin}/api/v1/health`, {
					headers: { ...headers, authorization: `Bearer ${"é".repeat(13)}` },
				})
			).status,
		).toBe(401);
	});
});
