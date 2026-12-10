import type { DatabaseSync } from "node:sqlite";
import { cancelAgentStates, type ReviewSession } from "@hunkyard/domain";
import { parseSession } from "./snapshot-trust";
import { cleanup, journal, runKey, terminal } from "./sqlite-journal";
import { getSession, readSessionIfSupported, sessionIds, writeSession } from "./sqlite-sessions";

const runInputs = ["target", "policy", "snapshot", "context", "plan", "diagnostics"] as const;

const assertSaveAllowed = (current: ReviewSession | null, session: ReviewSession) => {
	if ((current ? current.revision + 1 : 0) !== session.revision) throw new Error("Session revision conflict. Reload before changing it.");
	if (!current) return;
	if (current.createdAt !== session.createdAt || current.target.repository !== session.target.repository) {
		throw new Error("Session provenance is immutable.");
	}
	const sameRun = runKey(current) === runKey(session);
	if (sameRun && runInputs.some((key) => current[key] !== session[key] && JSON.stringify(current[key]) !== JSON.stringify(session[key])))
		throw new Error("Run input is immutable.");
	if (!sameRun && !terminal(current)) throw new Error("Finish or cancel the current run before starting another.");
};

export const saveSession = (db: DatabaseSync, session: ReviewSession) => {
	const current = getSession(db, session.id);
	assertSaveAllowed(current, session);
	writeSession(db, session);
	journal(db, session, current);
};

export const removeSession = (db: DatabaseSync, id: string, revision: number) => {
	const current = getSession(db, id);
	if (!current) return false;
	if (current.revision !== revision) throw new Error("Session revision conflict. Reload before deleting it.");
	if (!terminal(current)) throw new Error("Active sessions cannot be deleted.");
	db.prepare("DELETE FROM sessions WHERE id = ?").run(id);
	cleanup(db);
	return true;
};

export const pruneSessions = (db: DatabaseSync, before: string, keepLatest: number) => {
	const rows = db.prepare("SELECT id,revision,created_at FROM sessions ORDER BY created_at DESC,id").all();
	let count = 0;
	for (const row of rows.slice(keepLatest)) {
		if (typeof row.id !== "string" || typeof row.revision !== "number" || typeof row.created_at !== "string") {
			throw new Error("Invalid session metadata.");
		}
		const current = readSessionIfSupported(db, row.id);
		const expired = Date.parse(row.created_at) < Date.parse(before) && current && terminal(current);
		if (expired && removeSession(db, row.id, row.revision)) count++;
	}
	return count;
};

export const cancelInterruptedRuns = (db: DatabaseSync) => {
	let count = 0;
	for (const id of sessionIds(db)) {
		const current = readSessionIfSupported(db, id);
		if (!current || terminal(current)) continue;
		const session = parseSession({
			...current,
			revision: current.revision + 1,
			status: "cancelled",
			state: "interactive",
			completedAt: new Date().toISOString(),
			error: "Review interrupted by runtime shutdown. Start a new run to retry.",
		});
		cancelAgentStates(session);
		writeSession(db, session);
		journal(db, session, current);
		count++;
	}
	return count;
};
