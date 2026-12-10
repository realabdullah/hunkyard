import { lstat } from "node:fs/promises";
import { join } from "node:path";
import {
	agentCliToken,
	type DoctorBenchModelResult,
	type DoctorBenchReport,
	inspectAgentCli,
	probeModel,
	runDoctorBench,
	validateTarget,
} from "@hunkyard/agents";
import { loadAuthorizedProviderSecret, loadTarget } from "@hunkyard/context";
import { isAgentCliProvider, type ModelTarget } from "@hunkyard/domain";
import type { CliArgs } from "../args";
import { type Command, printJson } from "../command";
import { openRepository, type Repository, type Runtime, withRuntime } from "../repository";
import { type Ansi, createAnsi, shouldUseColor, terminalControl } from "../terminal/ansi";

const providerSecrets = (root: string) => (selected: ModelTarget) => loadAuthorizedProviderSecret(root, selected);

const parseModelList = (raw: string | undefined) => [
	...new Set(
		(raw ?? "")
			.split(",")
			.map((entry) => entry.trim())
			.filter(Boolean),
	),
];

const assertDoctorFlags = (args: CliArgs) => {
	const bench = args.has("--bench");
	if (!bench && (args.has("--all-models") || args.has("--models") || args.has("--allow-paid")))
		throw new Error("--all-models, --models, and --allow-paid require --bench.");
	if (bench && args.has("--no-probe")) throw new Error("Choose either --bench or --no-probe, not both.");
	if (args.has("--all-models") && args.has("--models")) throw new Error("Choose either --all-models or --models, not both.");
	if (args.has("--models") && !parseModelList(args.value("--models")).length) throw new Error("--models requires at least one model name.");
};

const historyWarnings = async (root: string, runtime: Runtime) => {
	const warnings: string[] = [];
	const legacy = await lstat(join(root, ".hunkyard", "sessions")).then(
		() => true,
		() => false,
	);
	if (legacy) warnings.push("Legacy sessions remain in .hunkyard/sessions and are not verified or migrated.");
	for (const session of await runtime.service.list())
		if (["queued", "running"].includes(session.status)) warnings.push(`Interrupted session ${session.id}: cancel it in the workspace.`);
	return warnings;
};

const inspectCli = async (root: string, target: ModelTarget, warnings: string[]) => {
	if (!isAgentCliProvider(target.provider)) return undefined;
	const cli = await inspectAgentCli(target, await agentCliToken(target, providerSecrets(root)));
	if (!cli.login.origin) return cli;
	const configured = new URL(target.endpoint).origin;
	if (cli.login.origin !== configured)
		warnings.push(
			`${target.provider} is logged in for ${cli.login.origin}, but this repository is configured for ${configured}. Run config with --endpoint ${cli.login.origin} --allow-cloud.`,
		);
	return cli;
};

const statusStyle: Record<"verified" | "failed" | "unavailable" | "untested", (ansi: Ansi) => (value: string) => string> = {
	verified: (ansi) => ansi.green,
	failed: (ansi) => ansi.red,
	unavailable: (ansi) => ansi.dim,
	untested: (ansi) => ansi.dim,
};

const verdictBadge: Record<DoctorBenchModelResult["verdict"], { label: string; style: (ansi: Ansi) => (value: string) => string }> = {
	pass: { label: "PASS", style: (ansi) => (value) => ansi.bold(ansi.green(value)) },
	warn: { label: "WARN", style: (ansi) => (value) => ansi.bold(ansi.yellow(value)) },
	fail: { label: "FAIL", style: (ansi) => (value) => ansi.bold(ansi.red(value)) },
};

const formatWall = (wallMs: number) => (wallMs < 1000 ? `${wallMs}ms` : `${(wallMs / 1000).toFixed(1)}s`);
const formatTokPerSec = (value: number | null) => (value === null ? "-" : value.toFixed(1));
const padCell = (text: string, width: number, style?: (value: string) => string) => {
	const padded = text.padEnd(width);
	return style ? style(padded) : padded;
};

const compareBySpeed = (left: DoctorBenchModelResult, right: DoctorBenchModelResult) =>
	right.bugsFound - left.bugsFound || (right.tokensPerSec ?? -1) - (left.tokensPerSec ?? -1) || left.wallMs - right.wallMs;

const benchRecommendation = (models: DoctorBenchModelResult[], configuredModel: string, endpoint: string) => {
	if (!models.length) return `No models found at ${endpoint}.`;
	const passing = models.filter((entry) => entry.verdict === "pass").sort(compareBySpeed);
	const best = passing[0];
	if (best)
		return best.model === configuredModel
			? `Configured model ${best.model} passed.`
			: `Recommended: ${best.model} (hunkyard config --model ${best.model})`;
	const usable = models.filter((entry) => entry.verdict === "warn").sort(compareBySpeed)[0];
	return usable ? `No model passed all checks; fastest usable candidate: ${usable.model}.` : "No tested models passed.";
};

const formatBenchRow = (entry: DoctorBenchModelResult, modelWidth: number, ansi: Ansi) => {
	const verdict = verdictBadge[entry.verdict];
	return [
		padCell(entry.model, modelWidth),
		padCell(entry.structuredOutput, 11, statusStyle[entry.structuredOutput](ansi)),
		padCell(entry.toolUse, 8, statusStyle[entry.toolUse](ansi)),
		padCell(`${entry.bugsFound}/${entry.bugsTotal}`, 4),
		padCell(String(entry.cleanFalsePositives), 8),
		padCell(formatTokPerSec(entry.tokensPerSec), 7),
		padCell(formatWall(entry.wallMs), 7),
		verdict.style(ansi)(verdict.label),
	].join("  ");
};

const formatBenchReport = (report: DoctorBenchReport, configuredModel: string, warnings: string[], ansi: Ansi) => {
	const lines: string[] = [`${ansi.bold("Doctor bench")} · ${report.provider} at ${report.endpoint} · ${formatWall(report.totalWallMs)}`];
	for (const warning of warnings) lines.push(ansi.yellow(`Warning: ${warning}`));
	if (report.models.length) {
		const modelWidth = Math.max(5, ...report.models.map((entry) => entry.model.length));
		const header = [
			"Model".padEnd(modelWidth),
			"Structured".padEnd(11),
			"Tools".padEnd(8),
			"Bugs".padEnd(4),
			"Clean FP".padEnd(8),
			"Tok/s".padEnd(7),
			"Wall".padEnd(7),
			"Verdict",
		].join("  ");
		lines.push("", ansi.dim(header));
		for (const entry of report.models) lines.push(formatBenchRow(entry, modelWidth, ansi));
	}
	const notes = report.models.flatMap((entry) => entry.notes.map((note) => `${entry.model}: ${note}`));
	if (notes.length) lines.push("", ...notes.map((note) => ansi.dim(note)));
	lines.push("", benchRecommendation(report.models, configuredModel, report.endpoint));
	return lines.join("\n");
};

const diagnose = async ({ args, root }: Repository, target: ModelTarget, warnings: string[]) => {
	validateTarget(target);
	const cli = await inspectCli(root, target, warnings);
	const probe = args.has("--no-probe") ? undefined : await probeModel(target, { resolveSecret: providerSecrets(root) });
	printJson({ ok: probe ? probe.ready : true, root, node: process.version, target, warnings, ...(cli ? { cli } : {}), probe });
	if (probe && !probe.ready) process.exitCode = 1;
};

const diagnoseBench = async ({ args, root }: Repository, target: ModelTarget, warnings: string[]) => {
	const json = args.has("--json");
	const controller = new AbortController();
	const onSigint = () => controller.abort();
	const showProgress = !json && Boolean(process.stderr.isTTY);
	const stderrAnsi = createAnsi(shouldUseColor({ isTTY: process.stderr.isTTY }));
	process.once("SIGINT", onSigint);
	try {
		const bench = await runDoctorBench(target, {
			allModels: args.has("--all-models"),
			models: args.has("--models") ? parseModelList(args.value("--models")) : undefined,
			allowPaid: args.has("--allow-paid"),
			signal: controller.signal,
			resolveSecret: providerSecrets(root),
			onModelStart: (model, index, total) => {
				if (showProgress) process.stderr.write(`${terminalControl.clearLine}${stderrAnsi.dim(`Benchmarking ${index + 1}/${total}: ${model}…`)}`);
			},
		});
		const cli = await inspectCli(root, target, warnings);
		if (!bench.ok) process.exitCode = 1;
		if (json) {
			printJson({ ok: bench.ok, root, node: process.version, target, warnings, ...(cli ? { cli } : {}), bench });
			return;
		}
		const ansi = createAnsi(shouldUseColor({ isTTY: process.stdout.isTTY }));
		console.log(formatBenchReport(bench, target.model, warnings, ansi));
	} catch (error) {
		if (controller.signal.aborted) {
			process.exitCode = 130;
			if (!json) console.error("Cancelled.");
			else printJson({ ok: false, root, target, warnings, error: "Cancelled." });
			return;
		}
		throw error;
	} finally {
		if (showProgress) process.stderr.write(terminalControl.clearLine);
		process.removeListener("SIGINT", onSigint);
	}
};

export const doctorCommand: Command<Repository> = {
	name: "doctor",
	parse: async (args) => {
		assertDoctorFlags(args);
		return openRepository(args);
	},
	run: (repository) =>
		withRuntime(repository, false, async (runtime) => {
			const target = await loadTarget(repository.root);
			const warnings = await historyWarnings(repository.root, runtime);
			try {
				if (repository.args.has("--bench")) await diagnoseBench(repository, target, warnings);
				else await diagnose(repository, target, warnings);
			} catch (error) {
				const message = error instanceof Error ? error.message : "Probe failed";
				if (!repository.args.has("--bench") || repository.args.has("--json")) {
					printJson({ ok: false, root: repository.root, target, warnings, error: message });
					process.exitCode = 1;
					return;
				}
				throw error;
			}
		}),
};
