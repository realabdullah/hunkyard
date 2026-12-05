import { GitHubUrlSchema, type Publication, type PullRequestContext, PullRequestContextSchema, type PullRequestRequest } from "@hunkyard/domain";
import { z } from "zod";
import { commentSchema, pullSchema, sha } from "./github-schemas";
import { readChecks } from "./pull-request-checks";
import { createTextBudget, readComments } from "./pull-request-comments";
import { createGitHubClient, type GitHubTransport } from "./transport";

export const createGitHubProvider = (transport?: GitHubTransport) => {
	const client = createGitHubClient(transport);
	const get = async (request: Pick<PullRequestRequest, "repository" | "number">) => {
		const pull = pullSchema.parse(await client.request("GET", `repos/${request.repository}/pulls/${request.number}`));
		if (
			pull.number !== request.number ||
			pull.base.repo.full_name.toLowerCase() !== request.repository.toLowerCase() ||
			pull.html_url.toLowerCase() !== `https://github.com/${request.repository}/pull/${request.number}`.toLowerCase()
		)
			throw new Error("GitHub PR identity mismatch.");
		return pull;
	};
	return {
		head: async (request: Pick<PullRequestRequest, "repository" | "number">) => {
			const pull = await get(request);
			return { headSha: pull.head.sha, baseSha: pull.base.sha, state: pull.state };
		},
		read: async (request: PullRequestRequest): Promise<PullRequestContext> => {
			const pull = await get(request);
			const prefix = `repos/${request.repository}`;
			const compared = z
				.object({ merge_base_commit: z.object({ sha }) })
				.parse(await client.request("GET", `${prefix}/compare/${pull.base.sha}...${pull.head.sha}`));
			const budget = createTextBudget();
			const description = budget.bound(pull.body);
			const comments = await readComments(client, { prefix, number: request.number, headSha: pull.head.sha }, budget.bound);
			const { checks, diagnostic } = await readChecks(client, `${prefix}/commits/${pull.head.sha}`);
			const truncated = budget.truncated();
			const diagnostics = [
				...(diagnostic ? [diagnostic] : []),
				...(truncated
					? [
							`${truncated} remote text entries truncated: 20000 characters/entry, 200000 total. Comments remain advisory; omitted text is not reviewed.`,
						]
					: []),
			];
			const after = await get(request);
			if (after.head.sha !== pull.head.sha || after.base.sha !== pull.base.sha)
				throw new Error("PR changed during ingestion. Retry to capture a consistent revision.");
			return PullRequestContextSchema.parse({
				repository: request.repository,
				number: request.number,
				url: pull.html_url,
				title: pull.title,
				body: description,
				state: pull.state,
				baseSha: pull.base.sha,
				headSha: pull.head.sha,
				mergeBaseSha: compared.merge_base_commit.sha,
				fetchedAt: new Date().toISOString(),
				comments,
				checks,
				diagnostics,
			});
		},
		findPublication: async (publication: Publication): Promise<string | undefined> => {
			const marker = `<!-- hunkyard:${publication.id} -->`;
			const entries = await client.list(`repos/${publication.repository}/issues/${publication.number}/comments`);
			const comments = entries.map((entry) => commentSchema.parse(entry));
			for (const value of comments) {
				if (value.body?.includes(marker)) return value.html_url;
			}
			if (comments.some((value) => publication.dedupeKeys.some((key) => value.body?.includes(`<!-- hunkyard-finding:${key} -->`))))
				throw new Error("Matching findings already appear in a GitHub comment. Inspect existing comments before creating another publication.");
			return undefined;
		},
		publish: async (publication: Publication): Promise<string> => {
			const value = z
				.object({ html_url: GitHubUrlSchema })
				.parse(await client.request("POST", `repos/${publication.repository}/issues/${publication.number}/comments`, { body: publication.body }));
			return value.html_url;
		},
	};
};
