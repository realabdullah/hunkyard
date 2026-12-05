import {
	type AgentId,
	excludedPath,
	type FindingDraft,
	findingKey,
	type ModelTarget,
	type Orchestration,
	ReviewOutputSchema,
	type ReviewPlan,
	type ReviewSession,
	validateFindings,
} from "@hunkyard/domain";
import { recordReportedUsage, reserveSharedBudget } from "./budget";
import { citesOmittedSource } from "./cited-source";
import type { ReviewAgent } from "./ports";

type Severity = FindingDraft["severity"];
type Route = ReviewPlan["agents"][number];
type AgentState = Orchestration["agents"][number];
type Attribution = NonNullable<ReviewSession["findings"][number]["attributions"]>[number];
type AttributedDraft = FindingDraft & { attributions: Attribution[]; verified?: boolean };
type PlanRun = {
	session: ReviewSession & { plan: ReviewPlan };
	agent: ReviewAgent;
	instructions: string[];
	signal: AbortSignal;
	authorize: (target: ModelTarget) => Promise<void>;
	changed: (state: Orchestration, message: string) => Promise<void>;
};
type Run = PlanRun & { state: Orchestration; notify: (message: string) => Promise<void> };

const severityRank: Record<Severity, number> = { critical: 6, high: 5, major: 5, medium: 4, low: 3, minor: 3, info: 2 };
const severityAliases: Partial<Record<Severity, Severity>> = { major: "high", minor: "low" };

const agentState = (state: Orchestration, id: AgentId) => state.agents.find((entry) => entry.id === id);

const isRetryable = (error: unknown) => error instanceof Error && /unavailable|HTTP (?:429|5\d\d)|interrupted/i.test(error.message);

const validateAgentFindings = (session: ReviewSession, drafts: unknown) => {
	const valid = validateFindings(session.snapshot, ReviewOutputSchema.parse({ findings: drafts }).findings);
	for (const finding of valid) {
		finding.severity = severityAliases[finding.severity] ?? finding.severity;
		if (excludedPath(finding.file, session.policy.exclusions)) throw new Error("Model cited an excluded source.");
		if (citesOmittedSource(session, finding)) throw new Error("Model cited a source omitted by the context budget.");
	}
	return valid;
};

const changesCandidates = (findings: FindingDraft[], candidates: FindingDraft[]) =>
	findings.some((finding) => !candidates.some((candidate) => JSON.stringify(candidate) === JSON.stringify(finding)));

const requestAgent = async (run: Run, route: Route, result: AgentState, deadline: AbortSignal, candidates?: FindingDraft[]) => {
	const { session, state } = run;
	const raw = await run.agent.review({
		plugin: session.policy.plugin,
		snapshot: session.snapshot,
		instructions: run.instructions,
		exclusions: session.policy.exclusions,
		target: route.target,
		signal: deadline,
		agentId: route.id,
		context: session.context,
		candidates,
		reserve: reserveSharedBudget(state, session.plan, route, deadline),
		onUsage: recordReportedUsage(state),
		onProgress: (progress) => run.notify(`${route.id}: ${progress.stage} (attempt ${progress.attempt})`),
	});
	deadline.throwIfAborted();
	result.findings = validateAgentFindings(session, raw);
	if (candidates && changesCandidates(result.findings, candidates)) throw new Error("Verifier changed or invented a candidate.");
	result.status = "completed";
	await run.notify(`${route.id}: completed`);
	return result.findings;
};

const requestWithRetries = async (run: Run, route: Route, result: AgentState, candidates?: FindingDraft[]) => {
	const { retries } = run.session.plan.options;
	const deadline = AbortSignal.any([run.signal, AbortSignal.timeout(route.target.timeoutMs)]);
	for (let attempt = 0; attempt <= retries; attempt++) {
		deadline.throwIfAborted();
		result.attempts++;
		await run.authorize(route.target);
		try {
			return await requestAgent(run, route, result, deadline, candidates);
		} catch (error) {
			if (attempt >= retries || deadline.aborted || !isRetryable(error)) throw error;
			run.state.usageComplete = false;
			await run.notify(`${route.id}: retry`);
		}
	}
	throw new Error("Agent retry limit reached.");
};

/** Runs one agent; a failure is recorded in its state and returns null instead of throwing. */
const runAgent = async (run: Run, route: Route, candidates?: FindingDraft[]) => {
	const result = agentState(run.state, route.id);
	if (!result) throw new Error("Missing agent state.");
	try {
		run.signal.throwIfAborted();
		result.status = "running";
		await run.notify(`${route.id}: started`);
		return await requestWithRetries(run, route, result, candidates);
	} catch (error) {
		const message = error instanceof Error ? error.message : "Agent failed.";
		result.status = run.signal.aborted ? "cancelled" : "failed";
		run.state.usageComplete = false;
		result.error = run.signal.aborted ? "Review cancelled." : message;
		await run.notify(`${route.id}: ${result.status}`);
		return null;
	}
};

const dependenciesCompleted = (run: Run, route: Route) => {
	const after = run.session.plan.options.workflow?.nodes.find((node) => node.agent === route.id)?.after ?? [];
	return after.every((id) => agentState(run.state, id)?.status === "completed");
};

const runSpecialists = async (run: Run, routes: Route[]) => {
	const pending = new Map(routes.map((route) => [route.id, route]));
	while (pending.size && !run.signal.aborted) {
		const ready = [...pending.values()].filter((route) => dependenciesCompleted(run, route));
		if (!ready.length) return;
		const batch = ready.slice(0, run.session.plan.options.concurrency);
		for (const route of batch) pending.delete(route.id);
		await Promise.all(batch.map((route) => runAgent(run, route)));
	}
};

const addFinding = (findings: Map<string, AttributedDraft>, finding: FindingDraft, route: Route) => {
	const attribution: Attribution = { agent: route.id, target: route.target, promptVersion: "specialists-v2" };
	const key = findingKey(finding);
	const previous = findings.get(key);
	if (!previous) {
		findings.set(key, { ...finding, attributions: [attribution] });
		return;
	}
	if (severityRank[finding.severity] > severityRank[previous.severity]) previous.severity = finding.severity;
	if (!previous.attributions.some((entry) => entry.agent === route.id)) previous.attributions.push(attribution);
};

const mergeFindings = (state: Orchestration, routes: Route[]) => {
	const findings = new Map<string, AttributedDraft>();
	for (const route of routes) for (const finding of agentState(state, route.id)?.findings ?? []) addFinding(findings, finding, route);
	// Sorting makes the order independent of which agent finished first.
	return [...findings.values()].sort((a, b) => findingKey(a).localeCompare(findingKey(b)));
};

const verifyFindings = async (run: Run, merged: AttributedDraft[]) => {
	const verifier = run.session.plan.agents.find((route) => route.id === "verifier");
	if (!verifier || run.signal.aborted || run.state.agents.some((entry) => entry.status === "failed")) return merged;
	const candidates = merged.map(({ attributions: _attributions, verified: _verified, ...finding }) => finding);
	if (!candidates.length) {
		const result = agentState(run.state, "verifier");
		if (result) result.status = "completed";
		await run.notify("verifier: completed");
		return [];
	}
	const accepted = await runAgent(run, verifier, candidates);
	return merged
		.filter((finding) => accepted?.some((candidate) => findingKey(candidate) === findingKey(finding)))
		.map((finding) => ({ ...finding, verified: true }));
};

export const runReviewPlan = async (input: PlanRun): Promise<AttributedDraft[]> => {
	const state: Orchestration = {
		reservedTokens: 0,
		estimatedCostUsd: 0,
		reportedInputTokens: 0,
		reportedOutputTokens: 0,
		usageComplete: true,
		costComplete: true,
		agents: input.session.plan.agents.map(({ id }) => ({ id, status: "queued", attempts: 0, findings: [] })),
	};
	const run: Run = { ...input, state, notify: (message) => input.changed(structuredClone(state), message) };
	const specialists = input.session.plan.agents.filter((route) => route.id !== "verifier");
	await run.notify("Agents queued");
	await runSpecialists(run, specialists);
	const confirmed = await verifyFindings(run, mergeFindings(state, specialists));
	for (const entry of state.agents) if (entry.status === "queued") entry.status = "cancelled";
	await run.notify("Agents finished");
	input.signal.throwIfAborted();
	const failed = state.agents.find((entry) => entry.status === "failed");
	if (failed) throw new Error(`${failed.id}: ${failed.error ?? "Agent failed."}`);
	return confirmed;
};
