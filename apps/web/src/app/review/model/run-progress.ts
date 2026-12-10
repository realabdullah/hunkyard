import type { AgentId, DomainEvent, ReviewSession, SnapshotToolName, ToolCallRecord } from "@hunkyard/domain";

export type ReviewerStage = "waiting" | "working" | "done" | "failed";
export type ReviewerProgress = { id: AgentId; stage: ReviewerStage; attempt: number };
export type RunProgress = { startedAt: string | null; reviewers: ReviewerProgress[]; active: AgentId | null };

export type ActivityKind = "start" | "think" | "tool" | "verify" | "done" | "error";
export type ActivityEntry = {
	id: string;
	agent: AgentId;
	kind: ActivityKind;
	text: string;
	detail?: string | undefined;
	meta?: string | undefined;
	at: string;
};

const knownReviewers = new Set<string>([
	"correctness",
	"security",
	"frontend",
	"architecture",
	"testing",
	"data",
	"infrastructure",
	"api",
	"concurrency",
	"dependencies",
	"verifier",
]);
const reviewerLine =
	/^(\w+): (started|completed|failed|cancelled|retry|tool (read_file|find_definition|find_references|search|list_dir)|(request|tool|response|repair) \(attempt (\d+)\))$/;
const stageOf: Record<string, ReviewerStage> = { started: "working", completed: "done", failed: "failed", cancelled: "failed" };

const isReviewer = (id: string | undefined): id is AgentId => Boolean(id && knownReviewers.has(id));

type ParsedStep = {
	id: AgentId;
	stage: ReviewerStage;
	action: string;
	tool: SnapshotToolName | null;
	phase: string | null;
	attempt: number | null;
};

/** A reviewer's step from one progress event, or null when the event says nothing we know how to show. */
const stepOf = (event: DomainEvent): ParsedStep | null => {
	const message = event.type === "agent.progress" ? event.data.message : undefined;
	const match = typeof message === "string" ? reviewerLine.exec(message) : null;
	const id = match?.[1];
	if (!match || !isReviewer(id)) return null;
	const action = match[2] ?? "";
	const tool = (match[3] as SnapshotToolName | undefined) ?? null;
	const phase = match[4] ?? null;
	const attempt = match[5] ? Number(match[5]) : null;
	return { id, stage: stageOf[action] ?? "working", action, tool, phase, attempt };
};

/**
 * Folds the run's progress events into one stage per reviewer. The server keeps only bounded phase text,
 * so anything unrecognised is ignored rather than shown.
 */
export const runProgress = (events: DomainEvent[], runId: string, planned: AgentId[]): RunProgress => {
	const run = events.filter((event) => event.runId === runId);
	const reviewers = new Map<AgentId, ReviewerProgress>(planned.map((id) => [id, { id, stage: "waiting", attempt: 0 }]));
	let active: AgentId | null = null;
	for (const step of run.map(stepOf)) {
		if (!step) continue;
		const attempt = step.attempt ?? reviewers.get(step.id)?.attempt ?? 0;
		reviewers.set(step.id, { id: step.id, stage: step.stage, attempt });
		if (step.stage === "working") active = step.id;
		else if (active === step.id) active = null;
	}
	const started = run.find((event) => event.type === "run.started");
	return { startedAt: started?.createdAt ?? null, reviewers: [...reviewers.values()], active };
};

const focusText: Record<AgentId, string> = {
	correctness: "Reviewing logic and edge cases",
	security: "Auditing for security risks",
	frontend: "Checking UI and browser behavior",
	architecture: "Inspecting boundaries and design",
	testing: "Checking test coverage and assertions",
	data: "Reviewing queries and data integrity",
	infrastructure: "Checking config and deployment safety",
	api: "Reviewing API contracts and compatibility",
	concurrency: "Checking async flows and race conditions",
	dependencies: "Auditing dependency and lockfile changes",
	verifier: "Verifying candidate findings against the diff",
};

const toolLabel: Record<SnapshotToolName, string> = {
	read_file: "Reading file",
	find_definition: "Looking up definition",
	find_references: "Checking references",
	search: "Searching snapshot",
	list_dir: "Listing directory",
};

const toolDetail = (tool: SnapshotToolName, record: ToolCallRecord | undefined): string | undefined => {
	if (!record) return undefined;
	const { args } = record;
	if (tool === "read_file" && typeof args.path === "string") {
		const range = typeof args.startLine === "number" && typeof args.endLine === "number" ? ` (L${args.startLine}–${args.endLine})` : "";
		return `${args.path}${range}`;
	}
	if ((tool === "find_definition" || tool === "find_references") && typeof args.symbol === "string") return args.symbol;
	if (tool === "search" && typeof args.query === "string") return `"${args.query}"`;
	if (tool === "list_dir") return typeof args.path === "string" && args.path ? args.path : ".";
	return undefined;
};

const completionMeta = (agent: AgentId, session: ReviewSession) => {
	const state = session.orchestration?.agents.find((entry) => entry.id === agent);
	if (!state) return undefined;
	const count = state.findings.length;
	if (agent === "verifier") return count ? `kept ${count}` : "none kept";
	return count ? `${count} candidate${count === 1 ? "" : "s"}` : "no issues";
};

const phaseText: Record<string, string> = {
	response: "Checking cited lines against diff",
	repair: "Re-validating citations and format",
};

const toolEntry = (
	base: Pick<ActivityEntry, "id" | "agent" | "at">,
	tool: SnapshotToolName,
	session: ReviewSession,
	toolIndex: Map<AgentId, number>,
): ActivityEntry => {
	const calls = session.orchestration?.agents.find((entry) => entry.id === base.agent)?.toolCalls ?? [];
	const next = toolIndex.get(base.agent) ?? 0;
	const record = calls[next];
	toolIndex.set(base.agent, next + 1);
	return {
		...base,
		kind: "tool",
		text: toolLabel[tool],
		detail: toolDetail(tool, record),
		meta: record ? `${record.durationMs}ms` : undefined,
	};
};

const terminalText: Record<string, string> = { cancelled: "Stopped", failed: "Failed" };

const phaseEntry = (step: ParsedStep, event: DomainEvent, session: ReviewSession, toolIndex: Map<AgentId, number>): ActivityEntry | null => {
	const base = { id: `${event.cursor}`, agent: step.id, at: event.createdAt };
	if (step.action === "started") return { ...base, kind: step.id === "verifier" ? "verify" : "start", text: focusText[step.id] };
	if (step.tool) return toolEntry(base, step.tool, session, toolIndex);
	if (step.phase === "request") {
		const suffix = step.attempt && step.attempt > 1 ? ` (attempt ${step.attempt})` : "";
		return { ...base, kind: "think", text: `Analyzing diff${suffix}…` };
	}
	const knownPhase = step.phase ? phaseText[step.phase] : undefined;
	if (knownPhase) return { ...base, kind: "think", text: knownPhase };
	if (step.action === "retry") return { ...base, kind: "think", text: "Retrying after transient error…" };
	if (step.action === "completed") return { ...base, kind: "done", text: "Finished", meta: completionMeta(step.id, session) };
	const ended = terminalText[step.action];
	return ended ? { ...base, kind: "error", text: ended } : null;
};

/** Chronological reasoning/activity entries for a run, pairing live progress events with sanitized tool call records. */
export const reviewActivity = (events: DomainEvent[], runId: string, session: ReviewSession): ActivityEntry[] => {
	const toolIndex = new Map<AgentId, number>();
	const entries: ActivityEntry[] = [];
	for (const event of events) {
		if (event.runId !== runId) continue;
		const step = stepOf(event);
		if (!step) continue;
		const entry = phaseEntry(step, event, session, toolIndex);
		if (entry) entries.push(entry);
	}
	return entries;
};

/** `m:ss` from an instant to now, for the live run clock. */
export const elapsed = (from: string | null, now: number) => {
	if (!from) return "0:00";
	const seconds = Math.max(0, Math.floor((now - new Date(from).getTime()) / 1000));
	return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};
