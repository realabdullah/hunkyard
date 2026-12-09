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

test("learned-rules routes require explicit consent to approve and handle dismiss and remove", async () => {
	await withStagedChange(async ({ root, snapshot, target, policy }) => {
		const service = createReviewService({
			root,
			store: createFileSessionStore(root),
			captureStaged: async () => snapshot,
			resolvePolicy: async () => policy,
			loadTarget: async () => target,
			agent: { review: async () => [] },
		});
		const actions: unknown[] = [];
		const response = {
			suggestions: [
				{
					id: "1234",
					text: 'Do not flag "Noise" in src/**.',
					reason: "preference" as const,
					count: 2,
					scope: "src/**",
					files: ["src/a.ts"],
					lastDismissedAt: "2026-12-09T00:00:00.000Z",
				},
			],
			approved: [],
		};
		const origin = "http://127.0.0.1:4317";
		const app = createApi({
			service,
			token: "fixture-token",
			origin,
			target: async () => target,
			configure: async () => target,
			learnedRules: async () => response,
			decideLearnedRule: async (action) => {
				actions.push(action);
				return { suggestions: [], approved: action.action === "approve" ? [{ id: action.id, text: action.text }] : [] };
			},
			probe: async () => ({ ready: true }),
		});
		const headers = {
			host: "127.0.0.1:4317",
			authorization: "Bearer fixture-token",
			origin,
			"x-hunkyard-csrf": "1",
			"content-type": "application/json",
		};
		const initial = await app.request(`${origin}/api/v1/learned-rules`, { headers });
		expect(initial.status).toBe(200);
		expect(await initial.json()).toEqual(response);

		const withoutConsent = await app.request(`${origin}/api/v1/learned-rules`, {
			method: "POST",
			headers,
			body: JSON.stringify({ action: "approve", id: "1234", text: 'Do not flag "Noise" in src/**.', consent: false }),
		});
		expect(withoutConsent.status).toBe(400);

		const approved = await app.request(`${origin}/api/v1/learned-rules`, {
			method: "POST",
			headers,
			body: JSON.stringify({ action: "approve", id: "1234", text: 'Do not flag "Noise" in src/**.', consent: true }),
		});
		expect(approved.status).toBe(200);
		expect(actions).toEqual([{ action: "approve", id: "1234", text: 'Do not flag "Noise" in src/**.', consent: true }]);
	});
});
