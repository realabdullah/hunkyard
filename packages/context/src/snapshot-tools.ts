import { excludedPath, type ReviewSnapshot, redactSecrets, type SnapshotToolExecutor, type SnapshotToolName, safePath } from "@hunkyard/domain";
import { openSymbolCache, type SymbolCache } from "./graph/cache";
import { extractSymbols, type FileSymbols } from "./graph/symbols";

type Entry = { path: string; oid: string };

export type SnapshotToolsInput = {
	snapshot: ReviewSnapshot;
	exclusions: string[];
	entries: Entry[];
	read: (oid: string) => Promise<string | null>;
	cachePath?: string | undefined;
};

const maxOutputBytes = 8_000;
const maxReadLines = 120;
const maxScanFiles = 200;
const maxSearchMatches = 40;
const maxDefinitions = 25;
const maxDirEntries = 200;

const capOutput = (text: string) => {
	const redacted = redactSecrets(text);
	if (Buffer.byteLength(redacted) <= maxOutputBytes) return redacted;
	return `${redacted.slice(0, maxOutputBytes - 48)}\n... [truncated to ${maxOutputBytes} bytes]`;
};

const stringArg = (args: Record<string, unknown>, key: string) => (typeof args[key] === "string" ? args[key].trim() : "");

const lineArg = (args: Record<string, unknown>, key: string) => {
	const value = args[key];
	return typeof value === "number" && Number.isInteger(value) && value >= 1 ? value : undefined;
};

const normalizeDir = (raw: string) => {
	const cleaned = raw.replace(/^\/+|\/+$/g, "");
	if (!cleaned || cleaned === ".") return "";
	return safePath.parse(cleaned);
};

const retainedSources = (snapshot: ReviewSnapshot, exclusions: string[]) => {
	const files = new Map<string, string>();
	for (const change of snapshot.changes) {
		const path = change.newPath ?? change.oldPath;
		const oid = change.newOid ?? change.oldOid;
		if (!path || !oid || excludedPath(path, exclusions)) continue;
		const source = snapshot.sources.find((entry) => entry.oid === oid);
		if (typeof source?.text === "string") files.set(path, source.text);
	}
	return files;
};

const searchOrder = (paths: string[], changed: ReadonlySet<string>) =>
	[...paths].sort((a, b) => Number(changed.has(b)) - Number(changed.has(a)) || a.localeCompare(b));

const formatLines = (lines: string[], start: number, end: number) => {
	const slice = lines.slice(start - 1, end).map((line, index) => `${start + index}|${line}`);
	const footer = end < lines.length ? `\n... (${lines.length - end} more lines)` : "";
	return `${slice.join("\n")}${footer}`;
};

const listDirectory = (paths: string[], rawPath: string) => {
	const prefix = rawPath ? `${normalizeDir(rawPath)}/` : "";
	const children = new Set<string>();
	for (const path of paths) {
		if (!path.startsWith(prefix)) continue;
		const rest = path.slice(prefix.length);
		const slash = rest.indexOf("/");
		children.add(slash === -1 ? rest : `${rest.slice(0, slash)}/`);
	}
	const sorted = [...children].sort();
	if (!sorted.length) return `No files found under ${rawPath || "."}.`;
	const shown = sorted.slice(0, maxDirEntries);
	const extra = sorted.length > maxDirEntries ? `\n... (${sorted.length - maxDirEntries} more entries)` : "";
	return `${shown.join("\n")}${extra}`;
};

const parsePathPrefix = (rawPrefix: string) => {
	if (!rawPrefix) return { ok: true as const, prefix: "" };
	const parsed = safePath.safeParse(rawPrefix.replace(/\/+$/, ""));
	return parsed.success ? { ok: true as const, prefix: parsed.data } : { ok: false as const, error: `Invalid path filter: ${rawPrefix}` };
};

const matchesPrefix = (path: string, prefix: string) => !prefix || path === prefix || path.startsWith(`${prefix}/`);

const searchLines = (path: string, text: string, needle: string, matches: string[]) => {
	const lines = text.split("\n");
	for (let index = 0; index < lines.length && matches.length < maxSearchMatches; index += 1) {
		const line = lines[index] ?? "";
		if (line.toLowerCase().includes(needle)) matches.push(`${path}:${index + 1}: ${line.trim().slice(0, 200)}`);
	}
};

const definitionHits = (path: string, text: string, symbols: FileSymbols, symbol: string, matches: string[]) => {
	const lines = text.split("\n");
	for (const def of symbols.definitions) {
		if (def.name !== symbol || matches.length >= maxDefinitions) continue;
		const previewEnd = Math.min(def.endLine, def.startLine + 5);
		const preview = lines
			.slice(def.startLine - 1, previewEnd)
			.map((line, index) => `  ${def.startLine + index}|${line}`)
			.join("\n");
		matches.push(`${path}:${def.startLine}-${def.endLine}\n${preview}`);
	}
};

const referenceHits = (path: string, text: string, symbols: FileSymbols, symbol: string, matches: string[]) => {
	const lines = text.split("\n");
	const seen = new Set<number>();
	for (const ref of symbols.references) {
		if (ref.name !== symbol || seen.has(ref.line) || matches.length >= maxSearchMatches) continue;
		seen.add(ref.line);
		matches.push(`${path}:${ref.line}: ${(lines[ref.line - 1] ?? "").trim().slice(0, 200)}`);
	}
};

/** creates the five read-only frozen-snapshot tools with exclusion, path-safety and redaction enforcement. */
export const createSnapshotTools = (input: SnapshotToolsInput): SnapshotToolExecutor => {
	const { snapshot, exclusions, read, cachePath } = input;
	const fallback = retainedSources(snapshot, exclusions);
	const entryByPath = new Map<string, string>();
	for (const entry of input.entries) {
		if (!excludedPath(entry.path, exclusions)) entryByPath.set(entry.path, entry.oid);
	}
	const allPaths = [...new Set([...entryByPath.keys(), ...fallback.keys()])].sort();
	const changed = new Set(snapshot.files);
	const orderedPaths = searchOrder(allPaths, changed);
	const blobCache = new Map<string, string | null>();
	const symbolCache = new Map<string, FileSymbols | null>();

	const readFileText = async (path: string): Promise<string | null> => {
		if (excludedPath(path, exclusions)) return null;
		if (blobCache.has(path)) return blobCache.get(path) ?? null;
		const oid = entryByPath.get(path);
		const text = oid ? await read(oid) : (fallback.get(path) ?? null);
		blobCache.set(path, text);
		return text;
	};

	const symbolsOf = async (path: string, text: string, diskCache: SymbolCache | null): Promise<FileSymbols | null> => {
		if (symbolCache.has(path)) return symbolCache.get(path) ?? null;
		const oid = entryByPath.get(path);
		const cached = oid ? diskCache?.get(oid) : undefined;
		const extracted = cached ?? (await extractSymbols(path, text));
		symbolCache.set(path, extracted);
		return extracted;
	};

	const readFileTool = async (args: Record<string, unknown>) => {
		const rawPath = stringArg(args, "path");
		const parsed = safePath.safeParse(rawPath);
		if (!parsed.success) return `Invalid path: ${rawPath}`;
		if (excludedPath(parsed.data, exclusions)) return `Path is excluded: ${parsed.data}`;
		const text = await readFileText(parsed.data);
		if (text === null) return `File not found in frozen snapshot: ${parsed.data}`;
		const lines = text.split("\n");
		const start = Math.min(lineArg(args, "start_line") ?? 1, Math.max(lines.length, 1));
		const requestedEnd = lineArg(args, "end_line") ?? start + maxReadLines - 1;
		const end = Math.min(lines.length, Math.max(start, Math.min(requestedEnd, start + maxReadLines - 1)));
		return capOutput(`${parsed.data} (${start}-${end} of ${lines.length}):\n${formatLines(lines, start, end)}`);
	};

	const listDirTool = async (args: Record<string, unknown>) => {
		const rawPath = stringArg(args, "path");
		try {
			return capOutput(listDirectory(allPaths, rawPath));
		} catch {
			return `Invalid directory path: ${rawPath}`;
		}
	};

	const searchTool = async (args: Record<string, unknown>) => {
		const query = stringArg(args, "text");
		if (!query) return "Missing search text.";
		const filter = parsePathPrefix(stringArg(args, "path"));
		if (!filter.ok) return filter.error;
		const needle = query.toLowerCase();
		const matches: string[] = [];
		const candidates = orderedPaths.filter((path) => matchesPrefix(path, filter.prefix)).slice(0, maxScanFiles);
		for (const path of candidates) {
			if (matches.length >= maxSearchMatches) break;
			const text = await readFileText(path);
			if (text) searchLines(path, text, needle, matches);
		}
		return capOutput(matches.length ? matches.join("\n") : `No matches for "${query}".`);
	};

	const collectSymbolHits = async (symbol: string, limit: number, append: typeof definitionHits, diskCache: SymbolCache | null) => {
		const matches: string[] = [];
		let scanned = 0;
		for (const path of orderedPaths) {
			if (scanned >= maxScanFiles || matches.length >= limit) break;
			const text = await readFileText(path);
			if (!text?.includes(symbol)) continue;
			scanned += 1;
			const symbols = await symbolsOf(path, text, diskCache);
			if (symbols) append(path, text, symbols, symbol, matches);
		}
		return matches;
	};

	const symbolTool = async (symbol: string, mode: "definition" | "references") => {
		if (!symbol) return "Missing symbol name.";
		const limit = mode === "definition" ? maxDefinitions : maxSearchMatches;
		const append = mode === "definition" ? definitionHits : referenceHits;
		const diskCache = cachePath ? await openSymbolCache(cachePath) : null;
		try {
			const matches = await collectSymbolHits(symbol, limit, append, diskCache);
			return capOutput(matches.length ? matches.join("\n\n") : `No ${mode}s found for "${symbol}".`);
		} finally {
			diskCache?.close();
		}
	};

	const handlers: Record<SnapshotToolName, (args: Record<string, unknown>) => Promise<string>> = {
		read_file: readFileTool,
		list_dir: listDirTool,
		search: searchTool,
		find_definition: (args) => symbolTool(stringArg(args, "symbol"), "definition"),
		find_references: (args) => symbolTool(stringArg(args, "symbol"), "references"),
	};

	return {
		call: (name, args) => handlers[name](args),
	};
};
