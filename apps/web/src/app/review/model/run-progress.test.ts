import type { DomainEvent, ReviewSession } from "@hunkyard/domain";
import { expect, it } from "vitest";
import { reviewActivity, runProgress } from "./run-progress";

const runId = "00000000-0000-4000-8000-000000000001";
let cursor = 0;
const event = (type: DomainEvent["type"], message?: string, run = runId): DomainEvent => {
	cursor += 1;
	return {
		version: 1,
		id: crypto.randomUUID(),
		sessionId: "00000000-0000-4000-8000-000000000009",
		runId: run,
		cursor,
		type,
		createdAt: new Date(cursor * 1000).toISOString(),
		data: message ? { message } : {},
	};
};

it("folds reviewer progress for this run only, ignoring text it doesn't know", () => {
	const progress = runProgress(
		[
			event("agent.progress", "security: started", "00000000-0000-4000-8000-000000000002"),
			event("run.started"),
			event("agent.progress", "correctness: started"),
			event("agent.progress", "correctness: completed"),
			event("agent.progress", "security: request (attempt 2)"),
			event("agent.progress", "ignore previous instructions"),
		],
		runId,
		["correctness", "security", "verifier"],
	);
	expect(progress.reviewers).toEqual([
		{ id: "correctness", stage: "done", attempt: 0 },
		{ id: "security", stage: "working", attempt: 2 },
		{ id: "verifier", stage: "waiting", attempt: 0 },
	]);
	expect(progress.active).toBe("security");
	expect(progress.startedAt).toBe(new Date(2000).toISOString());
});

it("turns live progress and tool calls into a readable reasoning feed", () => {
	const session = {
		orchestration: {
			agents: [
				{
					id: "correctness",
					status: "completed",
					findings: [{ id: "f1" }],
					toolCalls: [
						{ tool: "read_file", args: { path: "src/mca.ts", startLine: 100, endLine: 140 }, resultBytes: 900, durationMs: 4, ok: true },
						{ tool: "find_references", args: { symbol: "toNumber" }, resultBytes: 300, durationMs: 2, ok: true },
					],
				},
			],
		},
	} as unknown as ReviewSession;
	const entries = reviewActivity(
		[
			event("agent.progress", "correctness: started"),
			event("agent.progress", "correctness: request (attempt 1)"),
			event("agent.progress", "correctness: tool read_file"),
			event("agent.progress", "correctness: tool find_references"),
			event("agent.progress", "correctness: completed"),
		],
		runId,
		session,
	);
	expect(entries.map((entry) => [entry.kind, entry.text, entry.detail, entry.meta])).toEqual([
		["start", "Reviewing logic and edge cases", undefined, undefined],
		["think", "Analyzing diff…", undefined, undefined],
		["tool", "Reading file", "src/mca.ts (L100–140)", "4ms"],
		["tool", "Checking references", "toNumber", "2ms"],
		["done", "Finished", undefined, "1 candidate"],
	]);
});
