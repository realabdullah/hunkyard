import { changedLines, diffSections, type ReviewSnapshot, redactSecrets } from "@hunkyard/domain";
import { addExcerpts, type ExcerptBudget } from "./excerpts";
import { blocksForLines } from "./graph/blocks";
import { openSymbolCache, type SymbolCache } from "./graph/cache";
import { isTestPath } from "./graph/languages";
import { type ChangedFile, configEntries, focusOf, importedEntries, type Parsed, rankRelated, testEntries } from "./graph/related";
import { mentionsAny, type Source, scanPool } from "./graph/scan";
import { extractSymbols, type FileSymbols } from "./graph/symbols";
import { type SemanticRetriever, semanticRank } from "./semantic";

type Entry = { path: string; oid: string };
type GraphInput = {
	snapshot: ReviewSnapshot;
	files: string[];
	available: Entry[];
	read: (oid: string) => Promise<string | null>;
	treeOid?: string | undefined;
	cachePath?: string | undefined;
	budget: ExcerptBudget;
	byteBudget: number;
	semantic: SemanticRetriever | undefined;
};

const repeatsDiffLines = 30;
const docFile = /\.(?:mdx?|txt|rst|adoc)$/i;
const noSymbols: FileSymbols = { definitions: [], references: [], imports: [] };

const surroundingOrder = (path: string) => {
	if (docFile.test(path)) return 2;
	if (isTestPath(path)) return 1;
	return 0;
};

const symbolsFor = async (file: Source, cache: SymbolCache | null, pending: { oid: string; symbols: FileSymbols }[]) => {
	const cached = cache?.get(file.oid);
	if (cached) return cached;
	const extracted = await extractSymbols(file.path, file.text);
	if (extracted) pending.push({ oid: file.oid, symbols: extracted });
	return extracted;
};

const loadChangedFiles = async (
	snapshot: ReviewSnapshot,
	files: string[],
	cache: SymbolCache | null,
	pending: { oid: string; symbols: FileSymbols }[],
): Promise<ChangedFile[]> => {
	const ranges = changedLines(snapshot);
	const loaded: ChangedFile[] = [];
	const ordered = [...files].sort((a, b) => surroundingOrder(a) - surroundingOrder(b));
	for (const path of ordered) {
		const change = snapshot.changes.find((entry) => (entry.newPath ?? entry.oldPath) === path);
		const source = change?.newOid ? snapshot.sources.find((entry) => entry.oid === change.newOid) : undefined;
		const lines = ranges.get(`new:${path}`);
		if (!change?.newOid || !source?.text || !lines) continue;
		const symbols = (await symbolsFor({ path, oid: change.newOid, text: source.text }, cache, pending)) ?? noSymbols;
		loaded.push({ path, oid: change.newOid, text: source.text, lines, symbols });
	}
	return loaded;
};

const surroundingBlocks = (file: ChangedFile) => {
	if (docFile.test(file.path)) return [];
	const lineCount = file.text.split("\n").length;
	return blocksForLines(file.symbols.definitions, file.lines, lineCount).filter((block) => {
		const changed = [...file.lines].filter((line) => line >= block.startLine && line <= block.endLine).length;
		return !(changed === block.endLine - block.startLine + 1 && changed > repeatsDiffLines);
	});
};

const parsePool = async (
	files: Source[],
	keepEmpty: Set<string>,
	cache: SymbolCache | null,
	pending: { oid: string; symbols: FileSymbols }[],
): Promise<Parsed[]> => {
	const parsed: Parsed[] = [];
	for (const file of files) {
		const symbols = await symbolsFor(file, cache, pending);
		if (symbols) parsed.push({ ...file, symbols });
		else if (keepEmpty.has(file.path)) parsed.push({ ...file, symbols: noSymbols });
	}
	return parsed;
};

const semanticMatches = async (snapshot: ReviewSnapshot, files: string[], pool: Source[], semantic: SemanticRetriever) => {
	const inputs = pool
		.map((file) => ({ path: file.path, text: redactSecrets(file.text.split("\n").slice(0, 80).join("\n")).slice(0, 3000) }))
		.filter((entry) => entry.text.trim());
	const query = redactSecrets(
		diffSections(snapshot)
			.filter((patch) => files.includes(patch.newPath ?? patch.oldPath ?? ""))
			.map((patch) => patch.text)
			.join("\n"),
	).slice(0, 3000);
	return { candidates: inputs.length, paths: await semanticRank(query, inputs, semantic) };
};

const uniqueEntries = (groups: Entry[][]) => {
	const seen = new Set<string>();
	return groups.flat().filter((entry) => {
		if (seen.has(entry.path)) return false;
		seen.add(entry.path);
		return true;
	});
};

/** adds enclosing blocks of the change, then ranked definitions, callers, imports, configs and tests, and returns the semantic candidate count. */
export const addGraphContext = async (input: GraphInput) => {
	const { snapshot, files, available, read, treeOid, cachePath, budget, byteBudget, semantic } = input;
	const cache = cachePath ? await openSymbolCache(cachePath) : null;
	const pending: { oid: string; symbols: FileSymbols }[] = [];
	try {
		if (cache && treeOid) cache.recordTree(treeOid, available);
		const changed = await loadChangedFiles(snapshot, files, cache, pending);
		for (const file of changed)
			addExcerpts(budget, Math.floor(byteBudget * 0.55), { ...file, reason: "surrounding", blocks: surroundingBlocks(file) });
		const focus = focusOf(changed);
		const imported = importedEntries(changed, available);
		const tests = testEntries(files, available);
		const configs = configEntries(files, available);
		const forcedList = uniqueEntries([imported, tests, configs]);
		const scan = await scanPool({ entries: available, forced: forcedList, changedPaths: files, read });
		budget.omissions.push(...scan.omissions);
		const names = new Set([...focus.used, ...focus.changed]);
		const forced = new Set(forcedList.map((entry) => entry.path));
		const matched = scan.files.filter((file) => forced.has(file.path) || mentionsAny(file.text, names));
		const hints = {
			imported: new Set(imported.map((entry) => entry.path)),
			tests: new Set(tests.map((entry) => entry.path)),
			configs: new Set(configs.map((entry) => entry.path)),
		};
		const related = rankRelated(changed, await parsePool(matched, hints.configs, cache, pending), focus, hints);
		for (const file of related) addExcerpts(budget, byteBudget, file);
		if (cache && pending.length) cache.put(pending);
		if (!semantic) return 0;
		const taken = new Set(related.map((file) => file.path));
		const pool = scan.files.filter((file) => !taken.has(file.path));
		const found = await semanticMatches(snapshot, files, pool, semantic);
		for (const path of found.paths) {
			const file = pool.find((entry) => entry.path === path);
			if (file)
				addExcerpts(budget, byteBudget, {
					...file,
					reason: "semantic",
					blocks: [{ startLine: 1, endLine: Math.min(file.text.split("\n").length, 80) }],
				});
		}
		return found.candidates;
	} finally {
		cache?.close();
	}
};
