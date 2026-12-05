import { parsePullRequest } from "@hunkyard/domain";
import { pullRequestRequest } from "@hunkyard/testing";
import { expect, test, vi } from "vitest";
import { createGitHubClient } from "./transport";

test("GitHub bounded pagination, retry-after, auth failures and non-retriable POST contracts", async () => {
	const wait = vi.fn(async (_ms: number) => {});
	let calls = 0;
	const client = createGitHubClient(
		async () => (++calls === 1 ? { status: 429, headers: { "retry-after": "1" }, data: {} } : { status: 200, headers: {}, data: [] }),
		wait,
	);
	expect(await client.list("repos/owner/repo/issues/12/comments")).toEqual([]);
	expect(wait).toHaveBeenCalledWith(1000);
	for (const status of [401, 403, 429, 503]) {
		const transport = vi.fn(async () => ({ status, headers: { "retry-after": "120" }, data: {} }));
		await expect(
			createGitHubClient(transport, wait).request("POST", "repos/owner/repo/issues/12/comments", {
				body: "test",
			}),
		).rejects.toThrow();
		expect(transport).toHaveBeenCalledTimes(1);
	}
	let page = 0;
	const paged = createGitHubClient(async (_method, path) => {
		page += 1;
		expect(path).toContain(`page=${page}`);
		return {
			status: 200,
			headers: {},
			data: page === 1 ? Array.from({ length: 100 }, (_, id) => ({ id })) : [{ id: 101 }],
		};
	}, wait);
	expect(await paged.list("repos/owner/repo/issues/12/comments")).toHaveLength(101);
	const oversized = createGitHubClient(async () => ({ status: 200, headers: {}, data: Array(100).fill({}) }), wait);
	await expect(oversized.list("repos/owner/repo/issues/12/comments")).rejects.toThrow("pagination budget");
	expect(parsePullRequest("https://github.com/owner/repo/pull/12")).toEqual(pullRequestRequest);
	expect(() => parsePullRequest("https://evil.example/owner/repo/pull/12")).toThrow();
});
