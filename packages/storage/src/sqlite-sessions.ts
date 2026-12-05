import type { DatabaseSync } from "node:sqlite";
import type { ReviewSession } from "@hunkyard/domain";
import { validateSessionIntegrity } from "./session-validation";
import { parseSession, readTrustedSnapshot, trustedText } from "./snapshot-trust";
import { validateSnapshot } from "./snapshot-validation";

export const sessionIds = (db: DatabaseSync, invalidMessage = "Invalid session ID.") => {
	return db
		.prepare("SELECT id FROM sessions")
		.all()
		.map((row) => {
			if (typeof row.id !== "string") throw new Error(invalidMessage);
			return row.id;
		});
};

export const getSession = (db: DatabaseSync, id: string): ReviewSession | null => {
	const row = db.prepare("SELECT * FROM sessions WHERE id = ?").get(id);
	if (!row) return null;
	const snapshot = db.prepare("SELECT data FROM snapshots WHERE id = ?").get(row.snapshot_id ?? null);
	const policy = db.prepare("SELECT data FROM policies WHERE hash = ?").get(row.policy_hash ?? null);
	if (typeof row.data !== "string" || typeof snapshot?.data !== "string" || typeof policy?.data !== "string") {
		throw new Error("Immutable snapshot or policy is missing; history cannot be verified.");
	}
	const session = parseSession({
		...JSON.parse(row.data),
		snapshot: readTrustedSnapshot(String(row.snapshot_id), snapshot.data, validateSnapshot),
		policy: JSON.parse(policy.data),
	});
	validateSessionIntegrity(session);
	if (
		session.id !== row.id ||
		session.revision !== row.revision ||
		session.createdAt !== row.created_at ||
		session.snapshot.id !== row.snapshot_id ||
		session.policy.hash !== row.policy_hash
	) {
		throw new Error("SQLite session metadata does not match its retained data.");
	}
	return session;
};

const retainInputs = (db: DatabaseSync, session: ReviewSession) => {
	const snapshot = trustedText(session.snapshot) ?? JSON.stringify(session.snapshot);
	const policy = JSON.stringify(session.policy);
	const savedSnapshot = db.prepare("SELECT data FROM snapshots WHERE id = ?").get(session.snapshot.id);
	const savedPolicy = db.prepare("SELECT data FROM policies WHERE hash = ?").get(session.policy.hash);
	if (savedSnapshot && savedSnapshot.data !== snapshot) throw new Error("An immutable snapshot cannot be replaced.");
	if (savedPolicy && savedPolicy.data !== policy) throw new Error("An immutable policy cannot be replaced.");
	db.prepare("INSERT OR IGNORE INTO snapshots VALUES (?, ?)").run(session.snapshot.id, snapshot);
	db.prepare("INSERT OR IGNORE INTO policies VALUES (?, ?)").run(session.policy.hash, policy);
};

export const writeSession = (db: DatabaseSync, session: ReviewSession) => {
	retainInputs(db, session);
	const { snapshot, policy, ...data } = session;
	db.prepare(`INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET revision = excluded.revision, data = excluded.data, snapshot_id = excluded.snapshot_id, policy_hash = excluded.policy_hash`).run(
		session.id,
		session.revision,
		snapshot.id,
		policy.hash,
		session.createdAt,
		JSON.stringify(data),
	);
};
