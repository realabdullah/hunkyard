import type { DatabaseSync } from "node:sqlite";
import { DomainEventSchema } from "@hunkyard/domain";
import { appendEvent, runKey } from "./sqlite-journal";
import { getSession } from "./sqlite-sessions";

const genericProgress =
	/^(?:(?:correctness|security|frontend|architecture|testing|data|infrastructure|api|concurrency|dependencies|verifier): (?:started|completed|failed|cancelled|retry|tool (?:read_file|find_definition|find_references|search|list_dir)|(?:request|tool|response|repair) \(attempt [123]\))|Agents (?:queued|finished)|(?:request|tool|response|repair) \(attempt [123]\))$/;

export const listEvents = (db: DatabaseSync, sessionId: string, after: number) => {
	return db
		.prepare("SELECT cursor,data FROM events WHERE session_id = ? AND cursor > ? ORDER BY cursor")
		.all(sessionId, after)
		.map((row) => {
			if (typeof row.data !== "string" || typeof row.cursor !== "number") throw new Error("Invalid durable event.");
			return DomainEventSchema.parse({ ...JSON.parse(row.data), cursor: row.cursor });
		});
};

export const recordProgress = (db: DatabaseSync, sessionId: string, runId: string, message: string) => {
	const session = getSession(db, sessionId);
	if (!session || runKey(session) !== runId || session.status !== "running") throw new Error("Progress requires the active running review.");
	// provider messages are untrusted, so only bounded generic phase text is kept
	const known = message === "Reviewing staged changes" || genericProgress.test(message);
	appendEvent(db, session, "agent.progress", { message: known ? message : "Review in progress" });
};
