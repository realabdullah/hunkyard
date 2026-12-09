import { readFile } from "node:fs/promises";
import { z } from "zod";

const sha = z.string().regex(/^[0-9a-f]{40}$/);

export const EvalLanguageSchema = z.enum([
	"typescript",
	"python",
	"go",
	"rust",
	"java",
	"kotlin",
	"csharp",
	"ruby",
	"php",
	"c-cpp",
	"swift",
	"sql",
	"hcl",
	"yaml",
	"bash",
]);
export type EvalLanguage = z.infer<typeof EvalLanguageSchema>;

const CaseBaseSchema = z.object({
	id: z.string().regex(/^[a-z0-9-]+$/),
	language: EvalLanguageSchema,
	repo: z.string().regex(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/),
	license: z.string().min(1),
	commit: sha,
	parent: sha,
	changedLines: z.number().int().positive(),
});

export const BugCaseSchema = CaseBaseSchema.extend({
	kind: z.literal("bug"),
	bug: z.object({
		file: z.string().min(1),
		startLine: z.number().int().positive(),
		endLine: z.number().int().positive(),
		description: z.string().min(10).max(300),
	}),
	fix: sha,
	/** fix-cites-commit: the fix names the commit or PR it repairs. issue-linked-fix: an issue-linked fix whose removed lines blame to the commit. */
	source: z.enum(["fix-cites-commit", "issue-linked-fix", "security-advisory", "issue-linked-revert"]),
});
export type BugCase = z.infer<typeof BugCaseSchema>;

export const CleanCaseSchema = CaseBaseSchema.extend({
	kind: z.literal("clean"),
	note: z.string().min(10).max(300),
});

export const EvalCaseSchema = z.discriminatedUnion("kind", [BugCaseSchema, CleanCaseSchema]);
export type EvalCase = z.infer<typeof EvalCaseSchema>;

export const EvalManifestSchema = z
	.object({ version: z.literal(1), cases: z.array(EvalCaseSchema).min(1) })
	.refine((manifest) => new Set(manifest.cases.map((item) => item.id)).size === manifest.cases.length, "Case ids must be unique")
	.refine(
		(manifest) => manifest.cases.every((item) => item.kind === "clean" || item.bug.startLine <= item.bug.endLine),
		"Bug windows must start before they end",
	);

export const evalManifestPath = new URL("../../eval/manifest.json", import.meta.url);

export const loadEvalManifest = async (path: URL | string = evalManifestPath) => EvalManifestSchema.parse(JSON.parse(await readFile(path, "utf8")));
