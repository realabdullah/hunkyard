import type { HighlighterCore, LanguageRegistration } from "shiki/core";

export type TokenKind = "plain" | "keyword" | "string" | "comment" | "punct" | "number";
export type CodeToken = { text: string; kind: TokenKind; at: number };

type Grammar = () => Promise<{ default: LanguageRegistration[] }>;

const grammars: Record<string, Grammar> = {
	typescript: () => import("shiki/langs/typescript.mjs"),
	tsx: () => import("shiki/langs/tsx.mjs"),
	javascript: () => import("shiki/langs/javascript.mjs"),
	jsx: () => import("shiki/langs/jsx.mjs"),
	json: () => import("shiki/langs/json.mjs"),
	css: () => import("shiki/langs/css.mjs"),
	markdown: () => import("shiki/langs/markdown.mjs"),
	yaml: () => import("shiki/langs/yaml.mjs"),
	html: () => import("shiki/langs/html.mjs"),
	python: () => import("shiki/langs/python.mjs"),
	go: () => import("shiki/langs/go.mjs"),
	rust: () => import("shiki/langs/rust.mjs"),
	shellscript: () => import("shiki/langs/shellscript.mjs"),
};

const languageByExtension: Record<string, string> = {
	ts: "typescript",
	mts: "typescript",
	cts: "typescript",
	tsx: "tsx",
	js: "javascript",
	mjs: "javascript",
	cjs: "javascript",
	jsx: "jsx",
	json: "json",
	css: "css",
	scss: "css",
	md: "markdown",
	mdx: "markdown",
	yml: "yaml",
	yaml: "yaml",
	html: "html",
	py: "python",
	go: "go",
	rs: "rust",
	sh: "shellscript",
};

// The theme paints scopes with marker colours that are read back as token kinds, so CSS owns every colour.
const markers: Record<string, TokenKind> = {
	"#000001": "keyword",
	"#000002": "string",
	"#000003": "comment",
	"#000004": "punct",
	"#000005": "number",
};
const theme = {
	name: "atlas",
	type: "light" as const,
	fg: "#000000",
	bg: "#ffffff",
	settings: [
		{ settings: { foreground: "#000000" } },
		{
			scope: ["keyword", "storage", "constant.language", "variable.language", "entity.name.tag", "support.type.primitive"],
			settings: { foreground: "#000001" },
		},
		{ scope: ["string", "string.quoted", "string.template", "markup.inline.raw"], settings: { foreground: "#000002" } },
		{ scope: ["comment", "punctuation.definition.comment"], settings: { foreground: "#000003" } },
		{ scope: ["punctuation", "meta.brace", "keyword.operator"], settings: { foreground: "#000004" } },
		{ scope: ["constant.numeric"], settings: { foreground: "#000005" } },
	],
};

let highlighter: Promise<HighlighterCore> | null = null;

const load = () => {
	highlighter ??= (async () => {
		const [{ createHighlighterCore }, { createJavaScriptRegexEngine }] = await Promise.all([import("shiki/core"), import("shiki/engine/javascript")]);
		return createHighlighterCore({ themes: [theme], langs: [], engine: createJavaScriptRegexEngine() });
	})();
	return highlighter;
};

export const languageOf = (path: string) => languageByExtension[path.split(".").pop()?.toLowerCase() ?? ""] ?? null;

const maxLines = 6000;

/** Tokens for each line of a file (index 0 is line 1), or null when the language isn't known or the file is too long. */
export const highlightFile = async (path: string, text: string): Promise<CodeToken[][] | null> => {
	const language = languageOf(path);
	const grammar = language ? grammars[language] : undefined;
	if (!language || !grammar || text.split("\n").length > maxLines) return null;
	const core = await load();
	if (!core.getLoadedLanguages().includes(language)) await core.loadLanguage((await grammar()).default);
	return core
		.codeToTokensBase(text, { lang: language, theme: "atlas" })
		.map((line) => line.map((token) => ({ text: token.content, at: token.offset, kind: markers[token.color?.toLowerCase() ?? ""] ?? "plain" })));
};
