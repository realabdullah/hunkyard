import type { DatabaseSync } from "node:sqlite";
import { emptyInteraction, type Interaction, InteractionSchema } from "@hunkyard/domain";
import { getSession } from "./sqlite-sessions";

const storedInteraction = (db: DatabaseSync, sessionId: string) =>
	db.prepare("SELECT revision,data FROM interactions WHERE session_id = ?").get(sessionId);

export const readInteraction = (db: DatabaseSync, sessionId: string) => {
	if (!getSession(db, sessionId)) throw new Error("Session not found.");
	const row = storedInteraction(db, sessionId);
	if (typeof row?.data !== "string") return emptyInteraction(sessionId);
	const state = InteractionSchema.parse(JSON.parse(row.data));
	if (state.sessionId !== sessionId || state.revision !== row.revision) throw new Error("Interaction metadata does not match its retained data.");
	return state;
};

export const readInteractionForExport = (db: DatabaseSync, sessionId: string) => {
	const row = storedInteraction(db, sessionId);
	if (typeof row?.data !== "string") return emptyInteraction(sessionId);
	return InteractionSchema.parse(JSON.parse(row.data));
};

export const saveInteraction = (db: DatabaseSync, input: Interaction, expected: number) => {
	const state = InteractionSchema.parse(input);
	if (!getSession(db, state.sessionId)) throw new Error("Session not found.");
	const row = db.prepare("SELECT revision FROM interactions WHERE session_id = ?").get(state.sessionId);
	if ((row?.revision ?? 0) !== expected || state.revision !== expected + 1)
		throw new Error("Interaction revision conflict. Reload before changing it.");
	db.prepare(
		"INSERT INTO interactions VALUES (?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET revision = excluded.revision, data = excluded.data",
	).run(state.sessionId, state.revision, JSON.stringify(state));
};
