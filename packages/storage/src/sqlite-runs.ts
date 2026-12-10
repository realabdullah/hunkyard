import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import type { ReviewSession } from "@hunkyard/domain";
import { validateSessionIntegrity } from "./session-validation";
import { parseSession, readTrustedSnapshot } from "./snapshot-trust";
import { validateSnapshot } from "./snapshot-validation";
import { RetiredProviderError, retiredSessionProvider } from "./sqlite-sessions";

export const readRun = (db: DatabaseSync, row: Record<string, SQLOutputValue>): ReviewSession => {
	const snapshot = db.prepare("SELECT data FROM snapshots WHERE id = ?").get(row.snapshot_id ?? null)?.data;
	const policy = db.prepare("SELECT data FROM policies WHERE hash = ?").get(row.policy_hash ?? null)?.data;
	if (typeof row.data !== "string" || typeof snapshot !== "string" || typeof policy !== "string")
		throw new Error("Run immutable input is missing or modified.");
	const data = JSON.parse(row.data);
	if ("snapshot" in data || "policy" in data) throw new Error("Run payload contains unexpected inline input.");
	const retired = retiredSessionProvider(data);
	if (retired) throw new RetiredProviderError(retired, String(row.session_id ?? row.id ?? ""));
	const session = parseSession({
		...data,
		snapshot: readTrustedSnapshot(String(row.snapshot_id), snapshot, validateSnapshot),
		policy: JSON.parse(policy),
	});
	validateSessionIntegrity(session);
	if (
		(session.runId ?? session.id) !== row.id ||
		session.id !== row.session_id ||
		session.snapshot.id !== row.snapshot_id ||
		session.policy.hash !== row.policy_hash ||
		!db.prepare("SELECT snapshot_id FROM session_snapshots WHERE session_id = ? AND snapshot_id = ?").get(session.id, session.snapshot.id)
	)
		throw new Error("Run metadata disagrees with retained history.");
	return session;
};

const withDispositions = (db: DatabaseSync, session: ReviewSession, runId: string) => {
	const dispositions = db.prepare("SELECT finding_id,status FROM finding_dispositions WHERE run_id = ?").all(runId);
	return session.findings.map((finding): ReviewSession["findings"][number] => {
		const disposition = dispositions.find((entry) => entry.finding_id === finding.id);
		if (!disposition || (disposition.status !== "open" && disposition.status !== "dismissed")) {
			throw new Error("Finding disposition is missing or invalid.");
		}
		return { ...finding, status: disposition.status };
	});
};

export const listRuns = (db: DatabaseSync, sessionId: string) => {
	return db
		.prepare("SELECT * FROM runs WHERE session_id = ? ORDER BY rowid")
		.all(sessionId)
		.map((row) => {
			const session = readRun(db, row);
			const runId = session.runId ?? session.id;
			return { ...session, runId, findings: withDispositions(db, session, runId) };
		});
};
