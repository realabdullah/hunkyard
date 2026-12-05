import { validateTarget } from "@hunkyard/agents";
import { loadTarget } from "@hunkyard/context";
import { type CaptureRequest, type Finding, parsePullRequest, type ReviewOptions, RevisionRequestSchema } from "@hunkyard/domain";
import { printJson } from "../command";
import { planFingerprint } from "../plan-fingerprint";
import { type Repository, type Runtime, withRuntime } from "../repository";
import { reviewOptionsFromArgs } from "../review-options";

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
	if (expectedPlan && planFingerprint(session.plan) !== expectedPlan) {
		await runtime.service.cancel(session.id);
		throw new Error(planChanged);
	}
	const cancel = () => void runtime.service.cancel(session.id);
	process.once("SIGINT", cancel);
	await runtime.service.execute(session.id);
	process.removeListener("SIGINT", cancel);
	const result = await runtime.service.get(session.id);
	printResult(result, session.id, json);
	const exitCode = result ? exitCodes[result.status] : undefined;
	if (exitCode) process.exitCode = exitCode;
};

export const runReview = (input: ReviewInput) => withRuntime(input.repository, true, (runtime) => executeReview(runtime, input));
