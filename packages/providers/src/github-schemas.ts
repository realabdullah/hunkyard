import { GitHubRepositorySchema, GitHubUrlSchema } from "@hunkyard/domain";
import { z } from "zod";

export const sha = z.string().regex(/^[a-f0-9]{40}$/);
export const pullSchema = z.object({
	number: z.number().int(),
	html_url: GitHubUrlSchema,
	title: z.string().max(1000),
	body: z.string().max(65536).nullable(),
	state: z.enum(["open", "closed"]),
	base: z.object({ sha, repo: z.object({ full_name: GitHubRepositorySchema }) }),
	head: z.object({ sha }),
});
export const commentSchema = z.object({
	id: z.number().int().positive(),
	html_url: GitHubUrlSchema,
	body: z.string().max(65536).nullable(),
	user: z.object({ login: z.string().max(200) }).nullable(),
	state: z.string().max(100).optional(),
	path: z.string().max(1000).optional(),
	line: z.number().int().positive().nullable().optional(),
	side: z.enum(["LEFT", "RIGHT"]).optional(),
	commit_id: sha.optional(),
	original_commit_id: sha.optional(),
});
export const checkSchema = z.object({
	name: z.string().max(1000),
	status: z.string().max(100),
	conclusion: z.string().nullable(),
	html_url: z.string().nullable(),
});
export const statusSchema = z.object({
	context: z.string().max(1000),
	state: z.string().max(100),
	target_url: z.string().nullable(),
});
export const safeLink = (url: string | null) => {
	const parsed = GitHubUrlSchema.safeParse(url);
	return parsed.success ? parsed.data : null;
};
