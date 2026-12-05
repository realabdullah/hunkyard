import type { PullRequestContext } from "@hunkyard/domain";
import { commentSchema } from "./github-schemas";
import type { createGitHubClient } from "./transport";

type GitHubClient = ReturnType<typeof createGitHubClient>;
type Comment = PullRequestContext["comments"][number];

export const createTextBudget = () => {
	let remaining = 200000;
	let truncated = 0;
	return {
		bound: (body: string | null) => {
			const text = body ?? "";
			const retained = text.slice(0, Math.min(20000, remaining));
			remaining -= retained.length;
			if (retained.length < text.length) {
				truncated += 1;
				return `${retained}\n[Remote text truncated by context budget]`;
			}
			return retained;
		},
		truncated: () => truncated,
	};
};
const toComment = (entry: unknown, kind: Comment["kind"], headSha: string, bound: (body: string | null) => string): Comment => {
	const value = commentSchema.parse(entry);
	return {
		id: value.id,
		kind,
		author: value.user?.login ?? "deleted-user",
		body: bound(value.body),
		url: value.html_url,
		...(value.state ? { state: value.state } : {}),
		...(value.path ? { path: value.path } : {}),
		...(value.line !== undefined ? { line: value.line } : {}),
		...(value.side ? { side: value.side } : {}),
		...(value.commit_id ? { commitSha: value.commit_id } : {}),
		outdated: kind === "inline" && (value.line == null || value.commit_id !== headSha),
	};
};
export const readComments = async (
	client: GitHubClient,
	pull: { prefix: string; number: number; headSha: string },
	bound: (body: string | null) => string,
): Promise<Comment[]> => {
	const comments: Comment[] = [];
	for (const [kind, endpoint] of [
		["issue", `${pull.prefix}/issues/${pull.number}/comments`],
		["review", `${pull.prefix}/pulls/${pull.number}/reviews`],
		["inline", `${pull.prefix}/pulls/${pull.number}/comments`],
	] as const) {
		for (const entry of await client.list(endpoint)) comments.push(toComment(entry, kind, pull.headSha, bound));
	}
	return comments;
};
