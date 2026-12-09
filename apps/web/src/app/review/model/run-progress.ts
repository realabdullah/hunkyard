import type { AgentId, DomainEvent } from "@hunkyard/domain";

export type ReviewerStage = "waiting" | "working" | "done" | "failed";
export type ReviewerProgress = { id: AgentId; stage: ReviewerStage; attempt: number };
export type RunProgress = { startedAt: string | null; reviewers: ReviewerProgress[]; active: AgentId | null };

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
const reviewerLine = /^(\w+): (started|completed|failed|cancelled|retry|(?:request|tool|response|repair) \(attempt (\d+)\))$/;
const stageOf: Record<string, ReviewerStage> = { started: "working", completed: "done", failed: "failed", cancelled: "failed" };

const isReviewer = (id: string | undefined): id is AgentId => Boolean(id && knownReviewers.has(id));

/** A reviewer's step from one progress event, or null when the event says nothing we know how to show. */
const stepOf = (event: DomainEvent) => {
	const message = event.type === "agent.progress" ? event.data.message : undefined;
	const match = typeof message === "string" ? reviewerLine.exec(message) : null;
	const id = match?.[1];
	if (!match || !isReviewer(id)) return null;
	return { id, stage: stageOf[match[2] ?? ""] ?? "working", attempt: match[3] ? Number(match[3]) : null };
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

/** `m:ss` from an instant to now, for the live run clock. */
export const elapsed = (from: string | null, now: number) => {
	if (!from) return "0:00";
	const seconds = Math.max(0, Math.floor((now - new Date(from).getTime()) / 1000));
	return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};
