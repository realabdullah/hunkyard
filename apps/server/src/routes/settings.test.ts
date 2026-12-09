import { createReviewService } from "@hunkyard/core";
import { createFileSessionStore } from "@hunkyard/storage";
import { withStagedChange } from "@hunkyard/testing";
import { expect, test } from "vitest";
import { createApi } from "../app";

test("settings routes serve active policy and accept model, review or rule config updates", async () => {
	await withStagedChange(async ({ root, snapshot, target, policy }) => {
		const calls: unknown[] = [];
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
			configure: async (model, allowCloud, extra) => {
				calls.push({ model, allowCloud, extra });
				return target;
			},
			policy: async () => ({ policy, userRules: ["Avoid nested ternaries"] }),
			probe: async () => ({ ready: true }),
		});
		const headers = {
			host: "127.0.0.1:4317",
			authorization: "Bearer fixture-token",
			origin,
			"x-hunkyard-csrf": "1",
			"content-type": "application/json",
		};
		const policyResponse = await app.request(`${origin}/api/v1/policy`, { headers });
		expect(policyResponse.status).toBe(200);
		expect(await policyResponse.json()).toEqual({ policy, userRules: ["Avoid nested ternaries"] });

		const empty = await app.request(`${origin}/api/v1/config`, { method: "POST", headers, body: JSON.stringify({}) });
		expect(empty.status).toBe(400);

		const rulesUpdate = await app.request(`${origin}/api/v1/config`, {
			method: "POST",
			headers,
			body: JSON.stringify({ rules: ["Flag missing tests"] }),
		});
		expect(rulesUpdate.status).toBe(200);
		expect(calls).toEqual([{ model: undefined, allowCloud: undefined, extra: { review: undefined, rules: ["Flag missing tests"] } }]);
	});
});
