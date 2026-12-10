import { validateTarget } from "@hunkyard/agents";
import { loadTarget, readParsedDiagnostics } from "@hunkyard/context";
import { type CaptureRequest, type Finding, parsePullRequest, type ReviewOptions, RevisionRequestSchema } from "@hunkyard/domain";
import { printJson } from "../command";
import { planFingerprint } from "../plan-fingerprint";
import { type Repository, type Runtime, withRuntime } from "../repository";
import { reviewOptionsFromArgs } from "../review-options";
import { renderInlineReview } from "../terminal/inline";
import { createProgressReporter } from "../terminal/progress";
import { runTui, type TuiResult } from "../terminal/tui";
import { finishTuiOutcome } from "./triage";

export type ReviewInput = { repository: Repository; capture: CaptureRequest; sessionId?: string };

const planChanged = "Review plan changed after consent. Review destinations again before retrying.";

const defaultOptions = async (runtime: Runtime, sessionId?: string) => {
	const previous = sessionId ? (await runtime.service.get(sessionId))?.plan?.options : undefined;
	return previous ?? (await runtime.service.plan()).options;
};

const printRoutes = async (runtime: Runtime, review: ReviewOptions) => {
	for (const route of (await runtime.service.plan(review)).agents)
		console.log(`${route.id}: ${route.target.provider}/${route.target.model} at ${route.target.endpoint}`);
};

const startSession = async (runtime: Runtime, { repository, capture, sessionId }: ReviewInput, review: ReviewOptions) => {
	const { has, value } = repository.args;
	if (sessionId) {
		const { revision } = RevisionRequestSchema.parse({ revision: Number(value("--revision")) });
		return runtime.service.rerun(sessionId, revision, { recapture: has("--recapture"), review, allowGitHub: has("--allow-github") });
	}
	if (!has("--pr")) return runtime.service.start(capture, review);
	const pullRequest = parsePullRequest(value("--pr") ?? "", await runtime.service.github.repository());
	return runtime.service.startPullRequest({ ...pullRequest, allowGitHub: has("--allow-github") }, review);
};

const formatFinding = (finding: Finding) =>
	`${finding.severity.toUpperCase()} ${finding.file}:${finding.line} (${finding.side}) — ${finding.title}\n${finding.explanation}\nEvidence: ${finding.evidence}\nRecommendation: ${finding.recommendation}`;

type ReviewResult = Awaited<ReturnType<Runtime["service"]["get"]>>;

const printResult = (result: ReviewResult, sessionId: string, json: boolean) => {
	if (json) return printJson(result);
	const lines = [
		`${result?.status}: ${result?.findings.length ?? 0} findings`,
		`Session ${sessionId}`,
		result?.error ?? "",
		...(result?.context?.omissions?.map((entry) => `Omitted ${entry.path}: ${entry.reason}`) ?? []),
		...(result?.findings.map(formatFinding) ?? []),
	];
	console.log(lines.filter(Boolean).join("\n\n"));
};

const exitCodes: Partial<Record<string, number>> = { failed: 1, cancelled: 130 };

const runSessionWithProgress = async (runtime: Runtime, session: NonNullable<ReviewResult>, active: boolean) => {
	const agents = session.plan?.agents.map((route) => route.id) ?? ["correctness"];
	const progress = createProgressReporter({ agents, active });
	const cancel = () => {
		progress.stop();
		void runtime.service.cancel(session.id);
	};
	process.once("SIGINT", cancel);
	try {
		await runtime.service.execute(session.id, { onProgress: (update) => progress.update(update) });
	} finally {
		process.removeListener("SIGINT", cancel);
		progress.stop();
	}
};

const presentResult = async (
	runtime: Runtime,
	input: ReviewInput,
	sessionId: string,
	result: ReviewResult,
): Promise<{ sessionId: string; tuiResult: TuiResult } | null> => {
	const { has } = input.repository.args;
	const json = has("--json");
	if (json) {
		printJson(result);
		return null;
	}
	if (has("--inline") && result) {
		console.log(renderInlineReview({ session: result }));
		return null;
	}
	if (has("--tui") && result && (result.status === "completed" || result.findings.length > 0)) {
		const interaction = await runtime.service.interaction.read(result.id);
		const tuiResult = await runTui({ session: result, interaction, service: runtime.service });
		return { sessionId: result.id, tuiResult };
	}
	printResult(result, sessionId, false);
	return null;
};

const executeReview = async (runtime: Runtime, input: ReviewInput) => {
	const { has, value } = input.repository.args;
	const json = has("--json");
	const expectedPlan = value("--expected-plan");
	const target = await loadTarget(input.repository.root);
	validateTarget(target);
	if (!json) console.log(`Source destination: ${target.provider}/${target.model} at ${target.endpoint} (${target.privacy}).`);
	const review = reviewOptionsFromArgs(input.repository.args, await defaultOptions(runtime, input.sessionId));
	if (!json) await printRoutes(runtime, review);
	if (expectedPlan && planFingerprint(await runtime.service.plan(review)) !== expectedPlan) throw new Error(planChanged);
	const session = await startSession(runtime, input, review);
	if (!session) throw new Error("Session not found.");
	if (!json && session.diagnostics) {
		const { items, sources, truncatedCount } = session.diagnostics;
		const sourceSummary = sources.map((entry) => `${entry.label} [${entry.format}]`).join(", ");
		const truncated = truncatedCount ? `, ${truncatedCount} omitted by cap` : "";
		console.log(`Diagnostics: ${items.length} item(s) across ${sources.length} source(s) (${sourceSummary}${truncated}).`);
	}
	if (expectedPlan && planFingerprint(session.plan) !== expectedPlan) {
		await runtime.service.cancel(session.id);
		throw new Error(planChanged);
	}
	await runSessionWithProgress(runtime, session, !json);
	const result = await runtime.service.get(session.id);
	const exitCode = result ? exitCodes[result.status] : undefined;
	if (exitCode) process.exitCode = exitCode;
	return presentResult(runtime, input, session.id, result);
};

export const runReview = async (input: ReviewInput) => {
	const diagnosticPaths = input.repository.args.values("--diagnostics");
	const diagnostics = diagnosticPaths.length
		? await readParsedDiagnostics(diagnosticPaths, { cwd: process.cwd(), repoRoot: input.repository.root })
		: undefined;
	const repository = diagnostics ? { ...input.repository, grants: { ...input.repository.grants, diagnostics } } : input.repository;
	const outcome = await withRuntime(repository, true, (runtime) => executeReview(runtime, { ...input, repository }));
	if (outcome) await finishTuiOutcome(input.repository.args, input.repository.root, outcome.sessionId, outcome.tuiResult);
};
