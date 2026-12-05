import { randomUUID } from "node:crypto";
import type { ReviewSession } from "@hunkyard/domain";
import type { DurableStore } from "./durable-types";
import { exportHistory } from "./history-export";
import { assertHistoryImported } from "./history-import";
import { validateSessionIntegrity } from "./session-validation";
import { parseSession } from "./snapshot-trust";
import { validateSnapshot } from "./snapshot-validation";
import { transaction, withDatabase } from "./sqlite-database";
import { listEvents, recordProgress } from "./sqlite-events";
import { readInteraction, readInteractionForExport, saveInteraction } from "./sqlite-interactions";
import { listRuns } from "./sqlite-runs";
import { claimRuntime, ownsRuntime, releaseRuntime } from "./sqlite-runtime-lease";
import { cancelInterruptedRuns, pruneSessions, removeSession, saveSession } from "./sqlite-session-changes";
import { getSession } from "./sqlite-sessions";

export const createSqliteSessionStore = (root: string): DurableStore => {
	let leaseToken: string | undefined;
	const get = (id: string) => withDatabase(root, (db) => getSession(db, id));
	const runs = (id: string) => withDatabase(root, (db) => listRuns(db, id));

	const list = () => {
		return withDatabase(root, (db) =>
			db
				.prepare("SELECT id FROM sessions ORDER BY created_at DESC, id")
				.all()
				.map((row) => {
					if (typeof row.id !== "string") throw new Error("Invalid persisted session ID.");
					const session = getSession(db, row.id);
					if (!session) throw new Error("Missing persisted session.");
					return session;
				}),
		);
	};

	const save = async (input: ReviewSession) => {
		const session = parseSession(input);
		validateSessionIntegrity(session);
		await withDatabase(root, (db) => transaction(db, () => saveSession(db, session)));
	};

	const snapshots = (id: string) => {
		return withDatabase(root, (db) =>
			db
				.prepare(
					"SELECT data FROM snapshots JOIN session_snapshots ON snapshots.id = session_snapshots.snapshot_id WHERE session_id = ? ORDER BY snapshots.rowid",
				)
				.all(id)
				.map((row) => {
					if (typeof row.data !== "string") throw new Error("Invalid snapshot.");
					return validateSnapshot(JSON.parse(row.data));
				}),
		);
	};

	const acquireRuntime = async () => {
		const token = randomUUID();
		await withDatabase(root, (db) => transaction(db, () => claimRuntime(db, token)));
		leaseToken = token;
		return {
			release: async () => {
				await withDatabase(root, (db) => releaseRuntime(db, token));
				if (leaseToken === token) leaseToken = undefined;
			},
		};
	};

	const recover = () => {
		return withDatabase(root, (db) =>
			transaction(db, () => {
				if (!ownsRuntime(db, leaseToken)) throw new Error("Crash recovery requires exclusive runtime ownership.");
				return cancelInterruptedRuns(db);
			}),
		);
	};

	const prune: DurableStore["prune"] = async ({ before, keepLatest }) => {
		if (!Number.isInteger(keepLatest) || keepLatest < 0 || !Number.isFinite(Date.parse(before))) throw new Error("Invalid retention policy.");
		return withDatabase(root, (db) => transaction(db, () => pruneSessions(db, before, keepLatest)));
	};

	const usage = () => {
		return withDatabase(root, (db) => ({
			sessions: Number(db.prepare("SELECT count(*) AS n FROM sessions").get()?.n),
			runs: Number(db.prepare("SELECT count(*) AS n FROM runs").get()?.n),
			snapshots: Number(db.prepare("SELECT count(*) AS n FROM snapshots").get()?.n),
			bytes: Number(db.prepare("PRAGMA page_count").get()?.page_count) * Number(db.prepare("PRAGMA page_size").get()?.page_size),
		}));
	};

	return {
		get,
		list,
		save,
		runs,
		snapshots,
		interaction: (id) => withDatabase(root, (db) => readInteraction(db, id)),
		saveInteraction: (input, expected) => withDatabase(root, (db) => transaction(db, () => saveInteraction(db, input, expected))),
		assertHistoryMigrated: () => assertHistoryImported(root),
		events: (id, after = 0) => withDatabase(root, (db) => listEvents(db, id, after)),
		progress: (id, runId, message) => withDatabase(root, (db) => transaction(db, () => recordProgress(db, id, runId, message))),
		acquireRuntime,
		recover,
		delete: (id, revision) => withDatabase(root, (db) => transaction(db, () => removeSession(db, id, revision))),
		prune,
		usage,
		export: (id, redact = true) => {
			const interaction = (sessionId: string) => withDatabase(root, (db) => readInteractionForExport(db, sessionId));
			return exportHistory({ runs, session: get, interaction }, id, redact);
		},
	};
};
