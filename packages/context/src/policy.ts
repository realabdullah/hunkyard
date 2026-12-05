import { createHash } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { matchesPath, ProjectConfigSchema, type ReviewPolicyBundle } from "@hunkyard/domain";
import { globalRules, isMissing, readJson } from "./config";
import { cursorFiles, parseCursor } from "./cursor-rules";

type Sources = ReviewPolicyBundle["sources"];
type Candidate = { path: string; format: string; patterns: string[] };
type AdaptedSource = { text: string; patterns: string[]; diagnostic?: string };

const hash = (text: string) => createHash("sha256").update(text).digest("hex");
export const projectSettings = async (root: string) => {
	const location = join(root, ".hunkyard/config.json");
	try {
		if ((await lstat(location)).isSymbolicLink() || relative(await realpath(root), await realpath(location)).startsWith(".."))
			throw new Error("Project config escapes repository root.");
	} catch (error) {
		if (!isMissing(error)) throw error;
	}
	const result = ProjectConfigSchema.safeParse(await readJson(location));
	if (!result.success)
		throw new Error(
			"Project config accepts only rules and exclude, instructionSources, instructionOrder and contextBytes; privacy belongs in user config.",
		);
	return result.data;
};
const instructionFile = async (root: string, file: string): Promise<string | null> => {
	try {
		const path = join(root, file);
		const stat = await lstat(path);
		if (!stat.isFile() || stat.isSymbolicLink() || relative(await realpath(root), await realpath(path)).startsWith("..") || stat.size > 1_000_000)
			throw new Error("Unsafe or oversized instruction file.");
		return await readFile(path, "utf8");
	} catch (error) {
		if (isMissing(error)) return null;
		throw error;
	}
};
const nestedFiles = [
	["agents", "AGENTS.md"],
	["claude", "CLAUDE.md"],
] as const;
const rootFiles = [
	["copilot", ".github/copilot-instructions.md"],
	["hunkyard", ".hunkyard/review.md"],
	["pr-agent", ".pr_agent.toml"],
] as const;
const byDepthThenName = (a: string, b: string) => a.split("/").length - b.split("/").length || a.localeCompare(b, "en");
const ancestorDirectories = (changedPaths: string[]) => {
	const directories = new Set([""]);
	for (const path of changedPaths) for (let parent = dirname(path); parent !== "."; parent = dirname(parent)) directories.add(parent);
	return [...directories].sort(byDepthThenName);
};
const instructionCandidates = async (root: string, enabled: Set<string>, changedPaths: string[]): Promise<Candidate[]> => [
	...ancestorDirectories(changedPaths).flatMap((directory) =>
		nestedFiles
			.filter(([format]) => enabled.has(format))
			.map(([format, name]) => ({ path: directory ? `${directory}/${name}` : name, format, patterns: [directory ? `${directory}/**` : "**"] })),
	),
	...rootFiles.filter(([format]) => enabled.has(format)).map(([format, path]) => ({ path, format, patterns: ["**"] })),
	...(enabled.has("cursor") ? (await cursorFiles(root)).map((path) => ({ path, format: "cursor", patterns: [] })) : []),
];
// Deliberately narrow TOML adapter; arbitrary Qodo settings are not Hunkyard permissions.
const prAgentInstructions = (content: string, patterns: string[]): AdaptedSource => {
	const section = content.match(/\[pr_reviewer\]([\s\S]*?)(?=\n\[|$)/)?.[1] ?? "";
	const text = section.match(/extra_instructions\s*=\s*"""([\s\S]*?)"""/)?.[1] ?? section.match(/extra_instructions\s*=\s*"([^"\r\n]*)"/)?.[1] ?? "";
	return {
		text,
		patterns: text ? patterns : [],
		diagnostic: "only pr_reviewer.extra_instructions is supported; other TOML settings are not applied",
	};
};
const sourceAdapters: Record<string, (content: string, patterns: string[]) => AdaptedSource> = {
	cursor: parseCursor,
	"pr-agent": prAgentInstructions,
};
const adaptSource = (candidate: Candidate, content: string): AdaptedSource =>
	sourceAdapters[candidate.format]?.(content, candidate.patterns) ?? { text: content, patterns: candidate.patterns };
const readSources = async (root: string, candidates: Candidate[]) => {
	const sources: Sources = [];
	const diagnostics: string[] = [];
	for (const candidate of candidates) {
		const content = await instructionFile(root, candidate.path);
		if (!content) continue;
		const { text, patterns, diagnostic } = adaptSource(candidate, content);
		if (diagnostic) diagnostics.push(`${candidate.path}: ${diagnostic}`);
		sources.push({
			path: candidate.path,
			hash: hash(content),
			truncated: Buffer.byteLength(text) > 12000,
			format: candidate.format,
			patterns,
			content: new TextDecoder().decode(Buffer.from(text).subarray(0, 12000)),
		});
	}
	return { sources, diagnostics };
};
const nestedDepth = (path: string) => (/(?:^|\/)(?:AGENTS|CLAUDE)\.md$/.test(path) ? path.split("/").length - 1 : 0);
const orderSources = (sources: Sources, instructionOrder: string[]) => {
	const rank = (path: string) => instructionOrder.indexOf(path);
	return sources.sort((a, b) => {
		const left = rank(a.path);
		const right = rank(b.path);
		if (left >= 0 || right >= 0) return (left < 0 ? -1 : left) - (right < 0 ? -1 : right);
		return nestedDepth(a.path) - nestedDepth(b.path); // Root adapters first; nested rules override them.
	});
};
const effectiveInstructions = async (sources: Sources, rules: string[]) => {
	const instructions = [
		...sources
			.filter((source) => source.patterns?.includes("**") && source.content)
			.map((source) => `Repository advisory source ${source.path}:\n${source.content}`),
		...(rules.length ? [`Project advisory rules: ${rules.join("\n")}`] : []),
		...(await globalRules()).map((rule) => `User rule: ${rule}`),
	];
	if (Buffer.byteLength(instructions.join("\n")) > 48000) throw new Error("Effective rules exceed the 48 KB limit.");
	return instructions;
};
const rulesPerFile = (sources: Sources, changedPaths: string[]) =>
	[...new Set(changedPaths)].sort().map((path) => ({
		path,
		sourcePaths: sources
			.filter((source) => source.patterns?.some((pattern) => matchesPath(path, pattern)) && source.content)
			.map((source) => source.path),
	}));
const overlappingSources = (fileRules: ReturnType<typeof rulesPerFile>) =>
	fileRules
		.filter((rule) => rule.sourcePaths.length > 1)
		.map((rule) => ({
			path: rule.path,
			sources: rule.sourcePaths,
			resolution:
				"Overlapping advisory sources; later source takes precedence, then project rules, then user rules. instructionOrder explicitly overrides source order. Prose contradictions require owner inspection.",
		}));
export const resolvePolicy = async (root: string, changedPaths: string[] = []): Promise<ReviewPolicyBundle> => {
	const settings = await projectSettings(root);
	const enabled = new Set<string>(settings.instructionSources ?? ["agents", "claude", "copilot", "cursor", "pr-agent", "hunkyard"]);
	const { sources, diagnostics } = await readSources(root, await instructionCandidates(root, enabled, changedPaths));
	orderSources(sources, settings.instructionOrder);
	const fileRules = rulesPerFile(sources, changedPaths);
	const bundle = {
		version: 1 as const,
		instructions: await effectiveInstructions(sources, settings.rules),
		sources,
		exclusions: settings.exclude,
		fileRules,
		conflicts: overlappingSources(fileRules),
		diagnostics,
	};
	return { ...bundle, hash: hash(JSON.stringify(bundle)) };
};
