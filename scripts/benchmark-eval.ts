import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { loadProviderSecret } from "@hunkyard/context";
import { ProviderSchema } from "@hunkyard/domain";
import {
	compareEvalReports,
	createRubricJudge,
	EvalLanguageSchema,
	type EvalReport,
	evalCacheRoot,
	evalManifestPath,
	evalTarget,
	fetchEvalCases,
	loadEvalManifest,
	runEvalBenchmark,
	saveEvalReport,
	selectCases,
} from "../packages/testing/src/eval";

const usage = `Usage:
  pnpm benchmark eval list    [filters]
  pnpm benchmark eval fetch   [filters]
  pnpm benchmark eval run --provider NAME [--model NAME] [--endpoint URL] [--allow-paid] [--profile quick,standard,deep] [--verify] [--no-judge] [--concurrency N] [--out DIR] [filters]
  pnpm benchmark eval compare BASELINE_JSON CANDIDATE_JSON
Filters: --lang go,rust  --kind bug|clean  --case ID,ID  --limit N
Cache: $HUNKYARD_EVAL_CACHE or ~/.cache/hunkyard-eval. Results: .hunkyard/eval-results/.`;

const { positionals, values } = parseArgs({
	args: process.argv.slice(3),
	allowPositionals: true,
	options: {
		provider: { type: "string" },
		model: { type: "string" },
		endpoint: { type: "string" },
		"allow-paid": { type: "boolean", default: false },
		profile: { type: "string", default: "quick" },
		verify: { type: "boolean", default: false },
		"no-judge": { type: "boolean", default: false },
		concurrency: { type: "string", default: "1" },
		out: { type: "string" },
		lang: { type: "string", default: "" },
		kind: { type: "string", default: "" },
		case: { type: "string", default: "" },
		limit: { type: "string" },
	},
});
const list = (text: string) => text.split(",").filter(Boolean);
const kinds = { bug: "bug", clean: "clean" } as const;
const profiles = { quick: "quick", standard: "standard", deep: "deep" } as const;
const choose = <T extends Record<string, string>>(table: T, value: string, label: string): T[keyof T] => {
	const choice = table[value];
	if (!choice) throw new Error(`Unknown ${label}: ${value}`);
	return choice as T[keyof T];
};
const command = positionals[0] ?? "";
const manifest = await loadEvalManifest();
const cases = selectCases(manifest.cases, {
	languages: list(values.lang).map((language) => EvalLanguageSchema.parse(language)),
	kinds: list(values.kind).map((kind) => choose(kinds, kind, "kind")),
	ids: list(values.case),
	limit: values.limit === undefined ? undefined : Number(values.limit),
});
const cache = evalCacheRoot();

const listCases = async () => {
	for (const item of cases)
		console.log(
			`${item.id}\t${item.kind}\t${item.language}\t${item.kind === "bug" ? `${item.bug.file}:${item.bug.startLine}-${item.bug.endLine}` : ""}`,
		);
	console.log(`${cases.length} cases`);
};

const fetchCases = async () => {
	console.error(`Fetching ${cases.length} pinned commits (depth 2) into ${cache}.`);
	const failures = await fetchEvalCases(cases, cache, (line) => console.error(line));
	for (const failure of failures) console.error(failure);
	if (failures.length) process.exitCode = 1;
};

const runCases = async () => {
	const provider = ProviderSchema.parse(values.provider);
	const target = evalTarget({ provider, model: values.model, endpoint: values.endpoint, allowPaid: values["allow-paid"] });
	const sample = cases[0];
	if (!sample) throw new Error("No cases selected.");
	const reviewer = target(sample);
	const resolveSecret = (route: { provider: typeof provider }) => loadProviderSecret(process.cwd(), route.provider);
	const judge = values["no-judge"] ? undefined : createRubricJudge(reviewer, resolveSecret);
	const concurrency = Number(values.concurrency);
	if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8) throw new Error("--concurrency must be an integer between 1 and 8.");
	console.error(`Reviewing ${cases.length} public eval cases with ${provider} ${reviewer.model} (${reviewer.endpoint}).`);
	const results = await runEvalBenchmark({
		cases,
		cache,
		target,
		profiles: list(values.profile).map((profile) => choose(profiles, profile, "profile")),
		verify: values.verify,
		judge,
		resolveSecret,
		concurrency,
		onResult: (result) =>
			console.error(
				`${result.status === "completed" ? "done" : "FAILED"} ${result.caseId} ${result.profile} findings=${result.findings.length} hit=${result.locationHits.length > 0} ${result.verdicts.join(",")}`,
			),
	});
	const createdAt = new Date().toISOString();
	const report: EvalReport = {
		version: 1,
		createdAt,
		provider,
		model: reviewer.model,
		judge: judge ? `${provider} ${reviewer.model}` : null,
		manifestHash: createHash("sha256")
			.update(await readFile(evalManifestPath))
			.digest("hex"),
		selection: process.argv.slice(3).join(" "),
		results,
	};
	const directory = values.out
		? resolve(values.out)
		: join(resolve(".hunkyard/eval-results"), `${createdAt.replaceAll(":", "-")}-${provider}-${reviewer.model.replaceAll(/[^\w.-]/g, "_")}`);
	console.log(await saveEvalReport(directory, report));
};

const compareReports = async () => {
	const [beforePath, afterPath] = positionals.slice(1);
	if (!beforePath || !afterPath) throw new Error("Usage: pnpm benchmark eval compare BASELINE_JSON CANDIDATE_JSON");
	const readReport = async (path: string) => JSON.parse(await readFile(resolve(path), "utf8")) as EvalReport;
	console.log(compareEvalReports(await readReport(beforePath), await readReport(afterPath)));
};

const commands: Record<string, () => Promise<void>> = { list: listCases, fetch: fetchCases, run: runCases, compare: compareReports };
const run = commands[command];
if (!run) throw new Error(usage);
await run();
