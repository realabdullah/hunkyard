import type { DomainEvent } from "@hunkyard/domain";
import { expect, it } from "vitest";
import { runProgress } from "./run-progress";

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
