import type { DatabaseSync } from "node:sqlite";
import type { ReviewSession } from "@hunkyard/domain";
import { validateSessionIntegrity } from "./session-validation";
import { parseSession, readTrustedSnapshot, trustedText } from "./snapshot-trust";
import { validateSnapshot } from "./snapshot-validation";

const retiredProviders = new Set(["agentrouter"]);

export class RetiredProviderError extends Error {
	constructor(
		readonly provider: string,
		id: string,
	) {
		super(`Session ${id} used retired provider "${provider}" and can no longer be loaded.`);
	}
}

const retiredProviderOf = (value: unknown): string | undefined => {
	if (!value || typeof value !== "object") return undefined;
	if ("provider" in value && typeof value.provider === "string" && retiredProviders.has(value.provider)) return value.provider;
	return undefined;
};

const retiredPlanProvider = (plan: unknown): string | undefined => {
	if (!plan || typeof plan !== "object") return undefined;
	if ("baseTarget" in plan) {
		const hit = retiredProviderOf(plan.baseTarget);
		if (hit) return hit;
	}
	if (!("agents" in plan) || !Array.isArray(plan.agents)) return undefined;
	for (const route of plan.agents) {
		const hit = route && typeof route === "object" && "target" in route ? retiredProviderOf(route.target) : undefined;
		if (hit) return hit;
	}
	return undefined;
};

export const retiredSessionProvider = (data: unknown): string | undefined => {
	if (!data || typeof data !== "object") return undefined;
	if ("target" in data) {
		const hit = retiredProviderOf(data.target);
		if (hit) return hit;
	}
	return "plan" in data ? retiredPlanProvider(data.plan) : undefined;
};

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
	const raw = JSON.parse(row.data);
	const retired = retiredSessionProvider(raw);
	if (retired) throw new RetiredProviderError(retired, id);
	const session = parseSession({
		...raw,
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

export const readSessionIfSupported = (db: DatabaseSync, id: string): ReviewSession | null => {
	try {
		return getSession(db, id);
	} catch (error) {
		if (error instanceof RetiredProviderError) return null;
		throw error;
	}
};

export const sessionRepoRoot = (db: DatabaseSync, id: string): string | null => {
	try {
		return getSession(db, id)?.snapshot.repoRoot ?? null;
	} catch (error) {
		if (!(error instanceof RetiredProviderError)) throw error;
		const row = db.prepare("SELECT snapshot_id FROM sessions WHERE id = ?").get(id);
		const snapshot = db.prepare("SELECT data FROM snapshots WHERE id = ?").get(row?.snapshot_id ?? null);
		if (typeof snapshot?.data !== "string") throw new Error("Immutable snapshot or policy is missing; history cannot be verified.");
		return readTrustedSnapshot(String(row?.snapshot_id), snapshot.data, validateSnapshot).repoRoot;
	}
};

export const listSupportedSessions = (db: DatabaseSync): ReviewSession[] => {
	const sessions: ReviewSession[] = [];
	for (const row of db.prepare("SELECT id FROM sessions ORDER BY created_at DESC, id").all()) {
		if (typeof row.id !== "string") throw new Error("Invalid persisted session ID.");
		const session = readSessionIfSupported(db, row.id);
		if (session) sessions.push(session);
	}
	return sessions;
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
