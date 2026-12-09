import { type Block, blocksForLines, clamp, headBlock, mergeBlocks } from "./blocks";
import { isTestPath } from "./languages";
import { personalizedRank } from "./rank";
import { proximity, type Source } from "./scan";
import type { FileSymbols } from "./symbols";

export type Parsed = Source & { symbols: FileSymbols };
export type ChangedFile = Parsed & { lines: Set<number> };
export type Related = { path: string; oid: string; text: string; reason: "test" | "import" | "symbol" | "reference"; blocks: Block[] };
export type Focus = { used: Set<string>; changed: Set<string> };
type Hints = { imported: Set<string>; tests: Set<string>; configs: Set<string> };

const maxBlocksPerFile = 4;
const maxDefinitionOwners = 5;
const importNoise = new Set(["import", "from", "use", "using", "require", "include", "package", "static", "type", "const"]);
const configNames = new Set([
	"package.json",
	"tsconfig.json",
	"cargo.toml",
	"go.mod",
	"pyproject.toml",
	"composer.json",
	"gemfile",
	"pom.xml",
	"build.gradle",
	"build.gradle.kts",
	"variables.tf",
	"locals.tf",
	"outputs.tf",
	"values.yaml",
	"values.yml",
	"chart.yaml",
	"schema.prisma",
	"schema.sql",
	"schema.yml",
	"schema.yaml",
]);

const stemOf = (path: string) => (path.split("/").pop() ?? "").replace(/\.[^.]*$/, "").toLowerCase();
const dirOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
const lineCount = (text: string) => text.split("\n").length;
const touches = (block: Block, lines: Set<number>) => [...lines].some((line) => line >= block.startLine && line <= block.endLine);
const nearChanged = (lines: Set<number>, line: number) => lines.has(line) || lines.has(line - 1) || lines.has(line + 1);

export const focusOf = (changed: ChangedFile[]): Focus => {
	const used = new Set<string>();
	const names = new Set<string>();
	for (const file of changed) {
		for (const definition of file.symbols.definitions) if (touches(definition, file.lines)) names.add(definition.name);
		for (const reference of file.symbols.references) if (nearChanged(file.lines, reference.line)) used.add(reference.name);
	}
	const long = (set: Set<string>) => new Set([...set].filter((name) => name.length >= 3));
	return { used: long(used), changed: long(names) };
};

export const importedEntries = (changed: ChangedFile[], entries: { path: string; oid: string }[]) => {
	const changedPaths = changed.map((file) => file.path);
	const changedSet = new Set(changedPaths);
	const own = new Set(changedPaths.map(stemOf));
	const wanted = new Set(
		changed.flatMap((file) => file.symbols.imports.flatMap((text) => text.match(/[A-Za-z0-9_-]{3,}/g) ?? [])).map((token) => token.toLowerCase()),
	);
	for (const noise of importNoise) wanted.delete(noise);
	return entries
		.filter((entry) => !changedSet.has(entry.path) && wanted.has(stemOf(entry.path)) && !own.has(stemOf(entry.path)))
		.sort((a, b) => proximity(b.path, changedPaths) - proximity(a.path, changedPaths) || a.path.localeCompare(b.path, "en"))
		.slice(0, 8);
};

export const testEntries = (changedPaths: string[], entries: { path: string; oid: string }[]) => {
	const changedSet = new Set(changedPaths);
	const stems = changedPaths.map(stemOf).filter((stem) => stem.length >= 3);
	return entries
		.filter((entry) => !changedSet.has(entry.path) && isTestPath(entry.path) && stems.some((stem) => stemOf(entry.path).includes(stem)))
		.sort((a, b) => proximity(b.path, changedPaths) - proximity(a.path, changedPaths) || a.path.localeCompare(b.path, "en"))
		.slice(0, 6);
};

const isAncestorDir = (ancestor: string, path: string) => ancestor === "" || path.startsWith(`${ancestor}/`);

export const configEntries = (changedPaths: string[], entries: { path: string; oid: string }[]) => {
	const changedSet = new Set(changedPaths);
	return entries
		.filter((entry) => {
			if (changedSet.has(entry.path)) return false;
			const name = (entry.path.split("/").pop() ?? "").toLowerCase();
			if (!configNames.has(name) && !name.endsWith(".csproj")) return false;
			const dir = dirOf(entry.path);
			return changedPaths.some((path) => isAncestorDir(dir, path));
		})
		.sort((a, b) => proximity(b.path, changedPaths) - proximity(a.path, changedPaths) || a.path.localeCompare(b.path, "en"))
		.slice(0, 4);
};

const definitionOwners = (files: Parsed[]) => {
	const owners = new Map<string, string[]>();
	for (const file of files) {
		for (const definition of file.symbols.definitions) {
			owners.set(definition.name, [...(owners.get(definition.name) ?? []), file.path]);
		}
	}
	return owners;
};

const fileEdges = (files: Parsed[]) => {
	const owners = definitionOwners(files);
	const weights = new Map<string, number>();
	for (const file of files) {
		const referenced = new Set(file.symbols.references.map((reference) => reference.name));
		for (const name of referenced) {
			const defining = owners.get(name) ?? [];
			if (defining.length > maxDefinitionOwners) continue;
			for (const owner of defining) {
				if (owner === file.path) continue;
				const key = `${file.path}\0${owner}`;
				weights.set(key, (weights.get(key) ?? 0) + 1);
			}
		}
	}
	return [...weights].map(([key, weight]) => ({ from: key.split("\0")[0] ?? "", to: key.split("\0")[1] ?? "", weight }));
};

const definedBlocks = (file: Parsed, used: Set<string>) =>
	file.symbols.definitions
		.filter((definition) => used.has(definition.name))
		.sort((a, b) => a.endLine - a.startLine - (b.endLine - b.startLine))
		.slice(0, 3)
		.map((definition) => clamp(definition, definition.startLine));

const callerBlocks = (file: Parsed, changed: Set<string>) => {
	const lines = file.symbols.references.filter((reference) => changed.has(reference.name)).map((reference) => reference.line);
	return { lines, blocks: blocksForLines(file.symbols.definitions, lines.slice(0, 3), lineCount(file.text)) };
};

const reasonFor = (path: string, flags: { callers: boolean; defined: boolean; imported: boolean; testHint: boolean; configHint: boolean }) => {
	if (isTestPath(path)) return flags.callers || flags.testHint ? "test" : undefined;
	if (flags.imported || flags.configHint) return "import";
	if (flags.defined) return "symbol";
	return flags.callers ? "reference" : undefined;
};

const relate = (file: Parsed, focus: Focus, hints: Hints): Related | undefined => {
	const defined = definedBlocks(file, focus.used);
	const callers = callerBlocks(file, focus.changed);
	const reason = reasonFor(file.path, {
		callers: callers.lines.length > 0,
		defined: defined.length > 0,
		imported: hints.imported.has(file.path),
		testHint: hints.tests.has(file.path),
		configHint: hints.configs.has(file.path),
	});
	if (!reason) return undefined;
	const merged = mergeBlocks([...defined, ...callers.blocks]).slice(0, maxBlocksPerFile);
	const blocks = merged.length ? merged : [headBlock(file.text)];
	return { path: file.path, oid: file.oid, text: file.text, reason, blocks };
};

export const rankRelated = (changed: Parsed[], pool: Parsed[], focus: Focus, hints: Hints): Related[] => {
	const scores = personalizedRank(
		[...changed, ...pool].map((file) => file.path),
		fileEdges([...changed, ...pool]),
		changed.map((file) => file.path),
	);
	const score = (path: string) => scores.get(path) ?? 0;
	return pool.flatMap((file) => relate(file, focus, hints) ?? []).sort((a, b) => score(b.path) - score(a.path) || a.path.localeCompare(b.path, "en"));
};
