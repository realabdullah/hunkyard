import type { PullRequestContext } from "@hunkyard/domain";
import { z } from "zod";
import { checkSchema, safeLink, statusSchema } from "./github-schemas";
import { type createGitHubClient, GitHubError } from "./transport";

type GitHubClient = ReturnType<typeof createGitHubClient>;
type Checks = PullRequestContext["checks"];

const readCheckRuns = async (client: GitHubClient, commit: string, checks: Checks) => {
	for (let page = 1; page <= 10; page += 1) {
		const data = z
			.object({ total_count: z.number(), check_runs: z.array(checkSchema) })
			.parse(await client.request("GET", `${commit}/check-runs?per_page=100&page=${page}`));
		checks.push(
			...data.check_runs.map((entry) => ({
				name: entry.name,
				state: entry.status,
				conclusion: entry.conclusion,
				url: safeLink(entry.html_url),
			})),
		);
		if (checks.length >= data.total_count) return;
		if (page === 10) throw new Error("GitHub check pagination budget exceeded.");
	}
};
const readStatuses = async (client: GitHubClient, commit: string, checks: Checks) => {
	const statuses = z.array(statusSchema).parse(await client.list(`${commit}/statuses`));
	const seen = new Set<string>();
	for (const status of statuses) {
		if (seen.has(status.context)) continue;
		seen.add(status.context);
		checks.push({
			name: status.context,
			state: status.state,
			conclusion: null,
			url: safeLink(status.target_url),
		});
	}
};
export const readChecks = async (client: GitHubClient, commit: string): Promise<{ checks: Checks; diagnostic?: string }> => {
	const checks: Checks = [];
	try {
		await readCheckRuns(client, commit, checks);
		await readStatuses(client, commit, checks);
	} catch (error) {
		if (!(error instanceof GitHubError) || ![403, 404].includes(error.status)) throw error;
		return { checks, diagnostic: "Some checks/statuses unavailable: GitHub permission or rate limit refusal. No approval inferred." };
	}
	return { checks };
};
