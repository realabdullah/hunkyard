import { createHash } from "node:crypto";
import { isHostedProvider, type ModelTarget, type ReviewSnapshot } from "@hunkyard/domain";
import { probeModel, probeModelCapabilities } from "./capabilities";
import { createCorrectnessReviewer } from "./correctness-reviewer";
import { type ModelTransport, type SecretResolver, validateTarget } from "./transport";

export type DoctorBenchCase = {
	id: string;
	kind: "bug" | "clean";
	file: string;
	description: string;
	snapshot: ReviewSnapshot;
};

export type DoctorBenchCaseResult = {
	id: string;
	kind: "bug" | "clean";
	file: string;
	ok: boolean;
	findings: number;
	wallMs: number;
	error?: string | undefined;
};

export type DoctorBenchVerdict = "pass" | "warn" | "fail";

export type DoctorBenchModelResult = {
	model: string;
	ready: boolean;
	structuredOutput: "verified" | "failed" | "unavailable";
	toolUse: "verified" | "failed" | "untested";
	bugsFound: number;
	bugsTotal: number;
	cleanFalsePositives: number;
	tokensPerSec: number | null;
	wallMs: number;
	verdict: DoctorBenchVerdict;
	cases: DoctorBenchCaseResult[];
	notes: string[];
};

export type DoctorBenchReport = {
	ok: boolean;
	provider: ModelTarget["provider"];
	endpoint: string;
	checkedAt: string;
	totalWallMs: number;
	models: DoctorBenchModelResult[];
};

export type DoctorBenchOptions = {
	models?: string[] | undefined;
	allModels?: boolean | undefined;
	allowPaid?: boolean | undefined;
	signal?: AbortSignal | undefined;
	transport?: ModelTransport | undefined;
	resolveSecret?: SecretResolver | undefined;
	onModelStart?: ((model: string, index: number, total: number) => void) | undefined;
	onModelComplete?: ((result: DoctorBenchModelResult, index: number, total: number) => void) | undefined;
};

const sha1Hex = (text: string) => createHash("sha1").update(text).digest("hex");
const sha256Hex = (text: string) => createHash("sha256").update(text).digest("hex");

const buildMicroCase = (spec: {
	index: number;
	id: string;
	kind: "bug" | "clean";
	file: string;
	description: string;
	before: string[];
	removed: string[];
	added: string[];
	after: string[];
}): DoctorBenchCase => {
	const { index, id, kind, file, description, before, removed, added, after } = spec;
	const oldLines = [...before, ...removed, ...after];
	const newLines = [...before, ...added, ...after];
	const oldSource = `${oldLines.join("\n")}\n`;
	const newSource = `${newLines.join("\n")}\n`;
	const oldOid = sha1Hex(`old:${id}:${oldSource}`);
	const newOid = sha1Hex(`new:${id}:${newSource}`);
	const diff = [
		`diff --git a/${file} b/${file}`,
		`--- a/${file}`,
		`+++ b/${file}`,
		`@@ -1,${oldLines.length} +1,${newLines.length} @@`,
		...before.map((line) => ` ${line}`),
		...removed.map((line) => `-${line}`),
		...added.map((line) => `+${line}`),
		...after.map((line) => ` ${line}`),
		"",
	].join("\n");
	const snapshot: ReviewSnapshot = {
		version: 2,
		id: `00000000-0000-4000-8000-00000000000${index}`,
		scope: "staged",
		repoRoot: "/bench",
		repositoryGitDir: "/bench/.git",
		headSha: "1".repeat(40),
		baseTree: "2".repeat(40),
		indexTree: "3".repeat(40),
		diff,
		diffHash: sha256Hex(diff),
		gitVersion: "synthetic-bench",
		files: [file],
		changes: [{ status: "M", oldPath: file, newPath: file, oldMode: "100644", newMode: "100644", oldOid, newOid, binary: false }],
		sources: [
			{ oid: oldOid, bytes: String(Buffer.byteLength(oldSource)), text: oldSource },
			{ oid: newOid, bytes: String(Buffer.byteLength(newSource)), text: newSource },
		],
		createdAt: "2026-01-01T00:00:00.000Z",
	};
	return { id, kind, file, description, snapshot };
};

export const doctorBenchCases: readonly DoctorBenchCase[] = [
	buildMicroCase({
		index: 1,
		id: "null-deref",
		kind: "bug",
		file: "src/email.ts",
		description: "Nullable user dereference after removing guard",
		before: ["export const normalizeEmail = (user: { email: string } | null): string => {"],
		removed: ['  return user ? user.email.trim().toLowerCase() : "";'],
		added: ["  return user.email.trim().toLowerCase();"],
		after: ["};"],
	}),
	buildMicroCase({
		index: 2,
		id: "sql-injection",
		kind: "bug",
		file: "src/users.ts",
		description: "Untrusted id interpolated into SQL query",
		before: ["export const findUser = (db: { query: (sql: string, params?: unknown[]) => unknown }, id: string) => {"],
		removed: ['  return db.query("SELECT id, role FROM users WHERE id = ?", [id]);'],
		added: ['  return db.query("SELECT id, role FROM users WHERE id = \'" + id + "\'");'],
		after: ["};"],
	}),
	buildMicroCase({
		index: 3,
		id: "off-by-one",
		kind: "bug",
		file: "src/totals.ts",
		description: "Loop boundary <= reads past array end and yields NaN",
		before: ["export const sumAmounts = (amounts: number[]): number => {", "  let total = 0;"],
		removed: ["  for (let index = 0; index < amounts.length; index += 1) {"],
		added: ["  for (let index = 0; index <= amounts.length; index += 1) {"],
		after: ["    total += amounts[index];", "  }", "  return total;", "};"],
	}),
	buildMicroCase({
		index: 4,
		id: "clean-lookup",
		kind: "clean",
		file: "src/status.ts",
		description: "Clean refactor from branch to typed lookup table",
		before: [],
		removed: [
			'export const statusLabel = (status: "open" | "closed"): string => {',
			'  if (status === "open") return "Open";',
			'  return "Closed";',
			"};",
		],
		added: [
			'const labels: Record<"open" | "closed", string> = {',
			'  open: "Open",',
			'  closed: "Closed",',
			"};",
			'export const statusLabel = (status: "open" | "closed"): string => labels[status];',
		],
		after: [],
	}),
];

const bugsTotal = doctorBenchCases.filter((entry) => entry.kind === "bug").length;

const computeVerdict = (entry: {
	ready: boolean;
	structuredOutput: "verified" | "failed" | "unavailable";
	toolUse: "verified" | "failed" | "untested";
	bugsFound: number;
	cleanFalsePositives: number;
	errorCount: number;
}): DoctorBenchVerdict => {
	if (!entry.ready || entry.bugsFound === 0 || entry.errorCount >= doctorBenchCases.length) return "fail";
	if (entry.cleanFalsePositives > 1 || (entry.cleanFalsePositives > 0 && entry.bugsFound < 2)) return "fail";
	if (entry.structuredOutput !== "verified" && entry.bugsFound < 2) return "fail";
	if (
		entry.structuredOutput === "verified" &&
		entry.toolUse === "verified" &&
		entry.bugsFound >= 2 &&
		entry.cleanFalsePositives === 0 &&
		entry.errorCount === 0
	)
		return "pass";
	return "warn";
};

const runOneCase = async (
	reviewer: ReturnType<typeof createCorrectnessReviewer>,
	target: ModelTarget,
	benchCase: DoctorBenchCase,
	signal: AbortSignal,
): Promise<{ result: DoctorBenchCaseResult; outputTokens: number | null; elapsedMs: number }> => {
	const started = performance.now();
	let outputTokens = 0;
	let hasOutput = false;
	try {
		const findings = await reviewer.review({
			snapshot: benchCase.snapshot,
			instructions: [],
			exclusions: [],
			target,
			signal,
			onUsage: (_input, output) => {
				if (typeof output === "number" && Number.isFinite(output) && output >= 0) {
					outputTokens += output;
					hasOutput = true;
				}
			},
		});
		const elapsedMs = performance.now() - started;
		return {
			result: { id: benchCase.id, kind: benchCase.kind, file: benchCase.file, ok: true, findings: findings.length, wallMs: Math.round(elapsedMs) },
			outputTokens: hasOutput ? outputTokens : null,
			elapsedMs,
		};
	} catch (error) {
		if (signal.aborted) throw error;
		const elapsedMs = performance.now() - started;
		const message = error instanceof Error ? error.message : "Benchmark case failed.";
		return {
			result: { id: benchCase.id, kind: benchCase.kind, file: benchCase.file, ok: false, findings: 0, wallMs: Math.round(elapsedMs), error: message },
			outputTokens: hasOutput ? outputTokens : null,
			elapsedMs,
		};
	}
};

const runMicroCases = async (target: ModelTarget, signal: AbortSignal, options: DoctorBenchOptions) => {
	const reviewer = createCorrectnessReviewer({ transport: options.transport, resolveSecret: options.resolveSecret });
	const cases: DoctorBenchCaseResult[] = [];
	const notes: string[] = [];
	let bugsFound = 0;
	let cleanFalsePositives = 0;
	let errorCount = 0;
	let totalOutput = 0;
	let throughputMs = 0;

	for (const benchCase of doctorBenchCases) {
		signal.throwIfAborted();
		const run = await runOneCase(reviewer, target, benchCase, signal);
		cases.push(run.result);
		if (run.outputTokens !== null && run.elapsedMs > 0) {
			totalOutput += run.outputTokens;
			throughputMs += run.elapsedMs;
		}
		if (!run.result.ok) {
			errorCount += 1;
			notes.push(`${benchCase.id}: ${run.result.error ?? "failed"}`);
			continue;
		}
		if (benchCase.kind === "bug" && run.result.findings > 0) bugsFound += 1;
		if (benchCase.kind === "clean") cleanFalsePositives += run.result.findings;
	}

	const tokensPerSec = throughputMs > 0 ? Math.round((totalOutput / (throughputMs / 1000)) * 10) / 10 : null;
	return { bugsFound, cleanFalsePositives, errorCount, tokensPerSec, cases, notes };
};

const unavailableResult = (model: string, started: number, note: string): DoctorBenchModelResult => ({
	model,
	ready: false,
	structuredOutput: "unavailable",
	toolUse: "untested",
	bugsFound: 0,
	bugsTotal,
	cleanFalsePositives: 0,
	tokensPerSec: null,
	wallMs: Math.round(performance.now() - started),
	verdict: "fail",
	cases: [],
	notes: [note],
});

const benchOneModel = async (
	baseTarget: ModelTarget,
	model: string,
	signal: AbortSignal,
	options: DoctorBenchOptions,
): Promise<DoctorBenchModelResult> => {
	const started = performance.now();
	const target: ModelTarget = {
		...baseTarget,
		model,
		maxTokens: Math.min(baseTarget.maxTokens, 1024),
		timeoutMs: Math.min(baseTarget.timeoutMs, 30_000),
	};
	try {
		const capabilities = await probeModelCapabilities(target, {
			signal,
			transport: options.transport,
			resolveSecret: options.resolveSecret,
			probeTools: true,
			fresh: true,
		});
		if (!capabilities.ready) return unavailableResult(model, started, `Model "${model}" was not found on ${baseTarget.endpoint}.`);
		const micro = await runMicroCases(target, signal, options);
		const notes: string[] = [];
		if (capabilities.structuredOutput === "failed") notes.push("Schema probe failed; verify JSON or text mode compatibility.");
		if (capabilities.toolUse === "failed") notes.push("Tool probe failed; reviews fall back to two-pass verification without tools.");
		notes.push(...micro.notes);
		const verdict = computeVerdict({
			ready: true,
			structuredOutput: capabilities.structuredOutput,
			toolUse: capabilities.toolUse,
			bugsFound: micro.bugsFound,
			cleanFalsePositives: micro.cleanFalsePositives,
			errorCount: micro.errorCount,
		});
		return {
			model,
			ready: true,
			structuredOutput: capabilities.structuredOutput,
			toolUse: capabilities.toolUse,
			bugsFound: micro.bugsFound,
			bugsTotal,
			cleanFalsePositives: micro.cleanFalsePositives,
			tokensPerSec: micro.tokensPerSec,
			wallMs: Math.round(performance.now() - started),
			verdict,
			cases: micro.cases,
			notes,
		};
	} catch (error) {
		if (signal.aborted) throw error;
		return unavailableResult(model, started, error instanceof Error ? error.message : "Probe failed.");
	}
};

const resolveBenchModels = (baseTarget: ModelTarget, installedModels: string[], options: DoctorBenchOptions): string[] => {
	if (options.models) {
		const selected = [...new Set(options.models.map((entry) => entry.trim()).filter(Boolean))];
		if (!selected.length) throw new Error("Provide at least one model name.");
		return selected;
	}
	if (options.allModels) return [...new Set(installedModels)];
	return [baseTarget.model];
};

/** runs a fast synthetic quick-check sequentially across selected models; refuses hosted providers without allowPaid. */
export const runDoctorBench = async (baseTarget: ModelTarget, options: DoctorBenchOptions = {}): Promise<DoctorBenchReport> => {
	const signal = options.signal ?? new AbortController().signal;
	validateTarget(baseTarget);
	if (isHostedProvider(baseTarget.provider) && !options.allowPaid)
		throw new Error(
			`Refusing to run doctor --bench against hosted provider "${baseTarget.provider}" without --allow-paid. Switch to a local provider or pass --allow-paid.`,
		);

	const started = performance.now();
	const endpoint = await probeModel(baseTarget, {
		signal,
		transport: options.transport,
		resolveSecret: options.resolveSecret,
	});
	const modelNames = resolveBenchModels(baseTarget, endpoint.models, options);
	const models: DoctorBenchModelResult[] = [];
	for (let index = 0; index < modelNames.length; index += 1) {
		signal.throwIfAborted();
		const model = modelNames[index] ?? "";
		options.onModelStart?.(model, index, modelNames.length);
		const result = await benchOneModel(baseTarget, model, signal, options);
		models.push(result);
		options.onModelComplete?.(result, index, modelNames.length);
	}
	const ok =
		models.length > 0 && (options.allModels ? models.some((entry) => entry.verdict !== "fail") : models.every((entry) => entry.verdict !== "fail"));
	return {
		ok,
		provider: baseTarget.provider,
		endpoint: baseTarget.endpoint,
		checkedAt: new Date().toISOString(),
		totalWallMs: Math.round(performance.now() - started),
		models,
	};
};
