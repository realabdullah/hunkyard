import { createHash } from "node:crypto";
import type { Stats } from "node:fs";
import { lstat, readFile, realpath } from "node:fs/promises";
import { basename, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import {
	type BiomeJsonReport,
	BiomeJsonSchema,
	type DiagnosticFormat,
	type DiagnosticItem,
	type DiagnosticSeverity,
	type DiagnosticsBundle,
	type EslintJsonReport,
	EslintJsonSchema,
	maxDiagnosticInputBytes,
	normalizeDiagnosticsBundle,
	type ParsedDiagnosticSource,
	type SarifLog,
	SarifLogSchema,
	safePath,
} from "@hunkyard/domain";
import { isMissing } from "./config";

const sarifSeverity: Record<string, DiagnosticSeverity> = { error: "error", warning: "warning", note: "info", none: "info" };
const biomeSeverity: Record<string, DiagnosticSeverity> = {
	fatal: "error",
	error: "error",
	warning: "warning",
	information: "info",
	info: "info",
	hint: "info",
};
const eslintSeverity: Record<number, DiagnosticSeverity> = { 2: "error", 1: "warning", 0: "info" };
const tscSeverity: Record<string, DiagnosticSeverity> = { error: "error", warning: "warning", message: "info" };

const tscStandardLine = /^(.+?)\((\d+),(\d+)\):\s*(error|warning|message)\s+(TS\d+):\s*(.+)$/;
const tscPrettyLine = /^(.+?):(\d+):(\d+)\s+-\s+(error|warning|message)\s+(TS\d+):\s*(.+)$/;
const tscGlobalLine = /^(?:error|warning|message)\s+TS\d+:/;
const tscSummaryLine = /^Found\s+\d+\s+errors?(?:\s|$|\.)/;
const tscSnippetNoise = /^\s*(?:\d+\s|~+$|\S.*:\d+:\d+\s*$)/;

type SarifResult = NonNullable<SarifLog["runs"][number]["results"]>[number];
type BiomeEntry = BiomeJsonReport["diagnostics"][number];
type EslintMessage = EslintJsonReport[number]["messages"][number];

const positiveInt = (value: number | undefined) => (value !== undefined && Number.isInteger(value) && value >= 1 ? value : undefined);

const decodeFileUri = (raw: string): string | null => {
	try {
		const url = new URL(raw);
		return url.protocol === "file:" ? fileURLToPath(url) : null;
	} catch {
		return null;
	}
};

const relativeRepoPath = (absolutePath: string, roots: readonly string[]) => {
	const resolved = resolve(absolutePath);
	for (const base of roots) {
		const rel = relative(base, resolved);
		const normalized = process.platform === "win32" ? rel.replace(/\\/g, "/") : rel;
		if (!normalized || normalized === "." || normalized.startsWith("..") || isAbsolute(normalized)) continue;
		const parsed = safePath.safeParse(normalized);
		if (parsed.success) return parsed.data;
	}
	return null;
};

const normalizeDiagnosticPath = (raw: string, roots: readonly string[]): string | null => {
	const trimmed = raw.trim();
	if (!trimmed || trimmed.includes("\0")) return null;
	const candidate = trimmed.startsWith("file://") ? decodeFileUri(trimmed) : trimmed;
	if (!candidate) return null;
	if (isAbsolute(candidate)) return relativeRepoPath(candidate, roots);
	let relativeCandidate = candidate;
	while (relativeCandidate.startsWith("./")) relativeCandidate = relativeCandidate.slice(2);
	const parsed = safePath.safeParse(relativeCandidate);
	return parsed.success ? parsed.data : null;
};

const parseSarifItem = (result: SarifResult, tool: string, roots: readonly string[]): DiagnosticItem | null => {
	if (result.suppressions?.length || result.kind === "pass" || result.kind === "notApplicable") return null;
	const location = result.locations?.find((entry) => entry.physicalLocation?.artifactLocation?.uri)?.physicalLocation;
	const file = location?.artifactLocation?.uri ? normalizeDiagnosticPath(location.artifactLocation.uri, roots) : null;
	const message = (result.message?.text ?? result.message?.markdown ?? result.ruleId ?? "").trim();
	if (!file || !message) return null;
	const line = positiveInt(location?.region?.startLine);
	const column = positiveInt(location?.region?.startColumn);
	const rule = result.ruleId?.trim() || undefined;
	return {
		tool,
		file,
		...(line !== undefined ? { line } : {}),
		...(column !== undefined ? { column } : {}),
		severity: (result.level ? sarifSeverity[result.level] : undefined) ?? "warning",
		...(rule ? { rule } : {}),
		message,
	};
};

const parseSarif = (log: SarifLog, roots: readonly string[]) => {
	const items: DiagnosticItem[] = [];
	let totalItems = 0;
	for (const run of log.runs) {
		const tool = run.tool?.driver?.name?.trim() || "sarif";
		for (const result of run.results ?? []) {
			totalItems += 1;
			const item = parseSarifItem(result, tool, roots);
			if (item) items.push(item);
		}
	}
	return { format: "sarif" as const, totalItems, items };
};

const spanCoordinates = (sourceCode: string, offset: number) => {
	const prefix = sourceCode.slice(0, offset);
	const lines = prefix.split("\n");
	return { line: lines.length, column: (lines.at(-1)?.length ?? 0) + 1 };
};

const biomeCoordinates = (location: BiomeEntry["location"]) => {
	if (!location) return {};
	if (location.start?.line !== undefined) return { line: positiveInt(location.start.line), column: positiveInt(location.start.column) };
	if (location.span && typeof location.sourceCode === "string") return spanCoordinates(location.sourceCode, location.span[0]);
	return {};
};

const biomeMessage = (entry: BiomeEntry) => {
	if (typeof entry.description === "string" && entry.description.trim()) return entry.description.trim();
	if (typeof entry.message === "string") return entry.message.trim();
	if (Array.isArray(entry.message))
		return entry.message
			.map((part) => part.content ?? "")
			.join("")
			.trim();
	return "";
};

const parseBiomeItem = (entry: BiomeEntry, roots: readonly string[]): DiagnosticItem | null => {
	const rawPath = typeof entry.location?.path === "string" ? entry.location.path : entry.location?.path?.file;
	const file = rawPath ? normalizeDiagnosticPath(rawPath, roots) : null;
	const message = biomeMessage(entry);
	if (!file || !message) return null;
	const { line, column } = biomeCoordinates(entry.location);
	const rule = entry.category?.trim() || undefined;
	return {
		tool: "biome",
		file,
		...(line !== undefined ? { line } : {}),
		...(column !== undefined ? { column } : {}),
		severity: (entry.severity ? biomeSeverity[entry.severity] : undefined) ?? "warning",
		...(rule ? { rule } : {}),
		message,
	};
};

const parseBiome = (report: BiomeJsonReport, roots: readonly string[]) => {
	const items: DiagnosticItem[] = [];
	for (const entry of report.diagnostics) {
		const item = parseBiomeItem(entry, roots);
		if (item) items.push(item);
	}
	return { format: "biome" as const, totalItems: report.diagnostics.length, items };
};

const toEslintItem = (file: string, msg: EslintMessage): DiagnosticItem | null => {
	const message = msg.message.trim();
	if (!message) return null;
	const line = positiveInt(msg.line);
	const column = positiveInt(msg.column);
	const rule = msg.ruleId?.trim() || undefined;
	return {
		tool: "eslint",
		file,
		...(line !== undefined ? { line } : {}),
		...(column !== undefined ? { column } : {}),
		severity: (msg.severity !== undefined ? eslintSeverity[msg.severity] : undefined) ?? "warning",
		...(rule ? { rule } : {}),
		message,
	};
};

const parseEslint = (files: EslintJsonReport, roots: readonly string[]) => {
	const items: DiagnosticItem[] = [];
	let totalItems = 0;
	for (const entry of files) {
		const file = normalizeDiagnosticPath(entry.filePath, roots);
		totalItems += entry.messages.length;
		if (!file) continue;
		for (const msg of entry.messages) {
			const item = toEslintItem(file, msg);
			if (item) items.push(item);
		}
	}
	return { format: "eslint" as const, totalItems, items };
};

const matchTscHeader = (line: string) => {
	const standard = tscStandardLine.exec(line);
	if (standard) return { match: standard, pretty: false };
	const pretty = tscPrettyLine.exec(line);
	return pretty ? { match: pretty, pretty: true } : null;
};

const toTscItem = (match: RegExpExecArray, roots: readonly string[]): DiagnosticItem | null => {
	const file = normalizeDiagnosticPath(match[1] ?? "", roots);
	const line = positiveInt(Number(match[2]));
	const column = positiveInt(Number(match[3]));
	const severity = tscSeverity[match[4] ?? ""] ?? "error";
	const rule = match[5]?.trim() || undefined;
	const message = match[6]?.trim() ?? "";
	if (!file || !message) return null;
	return {
		tool: "tsc",
		file,
		...(line !== undefined ? { line } : {}),
		...(column !== undefined ? { column } : {}),
		severity,
		...(rule ? { rule } : {}),
		message,
	};
};

type TscParseState = {
	items: DiagnosticItem[];
	totalItems: number;
	recognized: boolean;
	lastStandard: DiagnosticItem | null;
};

const stepTscLine = (state: TscParseState, line: string, roots: readonly string[]) => {
	const header = matchTscHeader(line);
	if (header) {
		state.recognized = true;
		state.totalItems += 1;
		const item = toTscItem(header.match, roots);
		if (item) state.items.push(item);
		state.lastStandard = header.pretty ? null : item;
		return;
	}
	if (tscGlobalLine.test(line) || tscSummaryLine.test(line)) {
		state.recognized = true;
		state.lastStandard = null;
		return;
	}
	if (state.lastStandard && line.startsWith("  ") && line.trim() && !tscSnippetNoise.test(line)) {
		state.lastStandard.message = `${state.lastStandard.message} ${line.trim()}`;
		return;
	}
	state.lastStandard = null;
};

const parseTsc = (text: string, label: string, roots: readonly string[]) => {
	const clean = stripVTControlCharacters(text).replace(/\r\n/g, "\n");
	if (!clean.trim()) return { format: "tsc" as const, totalItems: 0, items: [] };
	const state: TscParseState = { items: [], totalItems: 0, recognized: false, lastStandard: null };
	for (const line of clean.split("\n")) stepTscLine(state, line, roots);
	if (!state.recognized) {
		throw new Error(`Unrecognized diagnostics format in "${label}". Expected SARIF 2.1.0, tsc output, or ESLint/Biome JSON.`);
	}
	return { format: "tsc" as const, totalItems: state.totalItems, items: state.items };
};

const parseJsonDiagnostics = (trimmed: string, label: string, roots: readonly string[]) => {
	let json: unknown;
	try {
		json = JSON.parse(trimmed);
	} catch {
		throw new Error(`Invalid JSON in diagnostic input "${label}".`);
	}
	const sarif = SarifLogSchema.safeParse(json);
	if (sarif.success) return parseSarif(sarif.data, roots);
	const biome = BiomeJsonSchema.safeParse(json);
	if (biome.success) return parseBiome(biome.data, roots);
	const eslint = EslintJsonSchema.safeParse(json);
	if (eslint.success) return parseEslint(eslint.data, roots);
	throw new Error(`Unrecognized JSON diagnostics format in "${label}". Expected SARIF 2.1.0, ESLint JSON, or Biome JSON.`);
};

const parseSourceText = (label: string, content: string, roots: readonly string[]): ParsedDiagnosticSource => {
	const text = content.charCodeAt(0) === 0xfeff ? content.slice(1) : content;
	const trimmed = text.trim();
	const parsed: { format: DiagnosticFormat; totalItems: number; items: DiagnosticItem[] } =
		trimmed.startsWith("{") || trimmed.startsWith("[") ? parseJsonDiagnostics(trimmed, label, roots) : parseTsc(text, label, roots);
	return {
		label,
		format: parsed.format,
		hash: createHash("sha256").update(content).digest("hex"),
		totalItems: parsed.totalItems,
		items: parsed.items,
	};
};

const decodeUtf8Buffer = (buffer: Buffer, label: string): string => {
	if (buffer.includes(0)) throw new Error(`Diagnostic input "${label}" contains binary data.`);
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
	} catch {
		throw new Error(`Diagnostic input "${label}" is not valid UTF-8.`);
	}
};

const readDiagnosticStdin = async (stdin: AsyncIterable<Buffer | string>): Promise<string> => {
	const chunks: Buffer[] = [];
	let totalBytes = 0;
	for await (const chunk of stdin) {
		const buffer = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
		totalBytes += buffer.byteLength;
		if (totalBytes > maxDiagnosticInputBytes) throw new Error('Diagnostic input "-" exceeds the 2 MB limit.');
		chunks.push(buffer);
	}
	return decodeUtf8Buffer(Buffer.concat(chunks), "-");
};

const readDiagnosticFile = async (inputPath: string, cwd: string) => {
	const resolvedPath = resolve(cwd, inputPath);
	let info: Stats;
	try {
		info = await lstat(resolvedPath);
	} catch (error) {
		if (isMissing(error)) throw new Error(`Diagnostic file not found: ${inputPath}`);
		throw error;
	}
	if (info.isSymbolicLink() || !info.isFile()) throw new Error(`Unsafe diagnostic file: ${inputPath}`);
	if (info.size > maxDiagnosticInputBytes) throw new Error(`Diagnostic input "${inputPath}" exceeds the 2 MB limit.`);
	const buffer = await readFile(resolvedPath);
	if (buffer.byteLength > maxDiagnosticInputBytes) throw new Error(`Diagnostic input "${inputPath}" exceeds the 2 MB limit.`);
	return { resolvedPath, content: decodeUtf8Buffer(buffer, inputPath) };
};

const repoRoots = async (repoRoot: string, canonicalRoot?: string) => {
	const resolved = canonicalRoot ?? (await realpath(repoRoot).catch(() => repoRoot));
	return [...new Set([repoRoot, resolved])];
};

const sourceLabel = (inputPath: string, resolvedPath: string | null, roots: readonly string[]) => {
	if (inputPath === "-") return "stdin";
	if (!resolvedPath) return basename(inputPath);
	return relativeRepoPath(resolvedPath, roots) ?? basename(resolvedPath);
};

/** parses a single raw diagnostic string (SARIF 2.1.0, tsc, ESLint JSON, or Biome JSON). */
export const parseDiagnosticsText = ({
	label = "diagnostics",
	content,
	repoRoot,
	canonicalRoot,
}: {
	label?: string | undefined;
	content: string;
	repoRoot: string;
	canonicalRoot?: string | undefined;
}): ParsedDiagnosticSource => {
	if (Buffer.byteLength(content) > maxDiagnosticInputBytes) throw new Error(`Diagnostic input "${label}" exceeds the 2 MB limit.`);
	const roots = canonicalRoot ? [...new Set([repoRoot, canonicalRoot])] : [repoRoot];
	return parseSourceText(label, content, roots);
};

/** reads and auto-detects diagnostic files or `-` stdin (max 2 MB per input). */
export const readParsedDiagnostics = async (
	paths: readonly string[],
	options: { repoRoot: string; cwd?: string | undefined; stdin?: AsyncIterable<Buffer | string> | undefined },
): Promise<ParsedDiagnosticSource[]> => {
	if (!paths.length) return [];
	if (paths.length > 32) throw new Error("At most 32 --diagnostics inputs may be supplied.");
	if (paths.filter((entry) => entry === "-").length > 1) throw new Error("Diagnostic stdin (-) can only be read once.");
	const cwd = options.cwd ?? process.cwd();
	const roots = await repoRoots(options.repoRoot);
	const sources: ParsedDiagnosticSource[] = [];
	for (const inputPath of paths) {
		if (inputPath === "-") {
			const content = await readDiagnosticStdin(options.stdin ?? process.stdin);
			sources.push(parseSourceText("stdin", content, roots));
			continue;
		}
		const { resolvedPath, content } = await readDiagnosticFile(inputPath, cwd);
		sources.push(parseSourceText(sourceLabel(inputPath, resolvedPath, roots), content, roots));
	}
	return sources;
};

/** ingests, filters, redacts, and caps diagnostic inputs against repository exclusions and snapshot files. */
export const ingestDiagnostics = async (options: {
	paths: readonly string[];
	repoRoot: string;
	exclusions: readonly string[];
	snapshotFiles: readonly string[];
	cwd?: string | undefined;
	stdin?: AsyncIterable<Buffer | string> | undefined;
}): Promise<DiagnosticsBundle> => {
	const sources = await readParsedDiagnostics(options.paths, options);
	return normalizeDiagnosticsBundle(sources, { exclusions: options.exclusions, snapshotFiles: options.snapshotFiles });
};
