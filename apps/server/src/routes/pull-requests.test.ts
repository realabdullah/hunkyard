import { createPullRequestFixture, pullRequestRequest } from "@hunkyard/testing";
import { expect, test, vi } from "vitest";
import { createApi } from "../app";

test("API launches PR, refresh requires consent, and local-only network access fails before provider calls", async () => {
	const f = await createPullRequestFixture();
	try {
		const app = createApi({
			service: f.service,
			token: "fixture-token",
			origin: "http://127.0.0.1:4317",
			target: async () => f.target,
			configure: async () => f.target,
			probe: async () => ({}),
		});
		const send = (path: string, body: unknown) =>
			app.request(`http://127.0.0.1:4317/api/v1${path}`, {
				method: "POST",
				headers: {
					host: "127.0.0.1:4317",
					authorization: "Bearer fixture-token",
					origin: "http://127.0.0.1:4317",
					"x-hunkyard-csrf": "1",
					"content-type": "application/json",
				},
				body: JSON.stringify(body),
			});
		f.target.privacy = "local-only";
		expect((await send("/github/reviews", pullRequestRequest)).status).toBe(400);
		expect(f.calls).toHaveLength(0);
		f.target.privacy = "cloud-allowed";
		const response = await send("/github/reviews", pullRequestRequest);
		expect(response.status).toBe(202);
		const value = (await response.json()) as { id: string; revision: number };
		await vi.waitFor(async () => expect((await f.service.get(value.id))?.status).toBe("completed"));
		const completed = await f.service.get(value.id);
		expect((await send(`/sessions/${value.id}/github/refresh`, { revision: completed?.revision })).status).toBe(400);
	} finally {
		await f.service.shutdown();
		await f.dispose();
	}
});
