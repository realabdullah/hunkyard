import type { DatabaseSync } from "node:sqlite";
import { SessionSchema } from "@hunkyard/domain";
import { validateSessionIntegrity } from "./session-validation";
import { dispositionActor, dispositionReason, journal, runKey } from "./sqlite-journal";
import { getSession, sessionIds } from "./sqlite-sessions";

type Migration = { from: number; apply?: (db: DatabaseSync) => void };

const baseSchema = `
  CREATE TABLE migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL) STRICT;
  CREATE TABLE snapshots (id TEXT PRIMARY KEY, data TEXT NOT NULL CHECK(json_valid(data))) STRICT;
  CREATE TABLE policies (hash TEXT PRIMARY KEY, data TEXT NOT NULL CHECK(json_valid(data))) STRICT;
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    revision INTEGER NOT NULL CHECK(revision >= 0),
    snapshot_id TEXT NOT NULL REFERENCES snapshots(id),
    policy_hash TEXT NOT NULL REFERENCES policies(hash),
    created_at TEXT NOT NULL,
    data TEXT NOT NULL CHECK(json_valid(data))
  ) STRICT;
  CREATE TRIGGER immutable_snapshot BEFORE UPDATE ON snapshots
    BEGIN SELECT RAISE(ABORT, 'An immutable snapshot cannot be replaced.'); END;
  CREATE TRIGGER immutable_policy BEFORE UPDATE ON policies
    BEGIN SELECT RAISE(ABORT, 'An immutable policy cannot be replaced.'); END;
`;

const durableSchema = `
 CREATE TABLE runs (id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, data TEXT NOT NULL CHECK(json_valid(data))) STRICT;
 CREATE TABLE session_snapshots (session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, snapshot_id TEXT NOT NULL REFERENCES snapshots(id), PRIMARY KEY(session_id,snapshot_id)) STRICT;
 CREATE TABLE events (cursor INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, data TEXT NOT NULL CHECK(json_valid(data))) STRICT;
 CREATE TABLE imports (session_id TEXT PRIMARY KEY, digest TEXT NOT NULL) STRICT;
 CREATE TABLE runtime_lease (id INTEGER PRIMARY KEY CHECK(id=1), pid INTEGER NOT NULL, token TEXT NOT NULL) STRICT;
`;

const dispositionsSchema = `CREATE TABLE IF NOT EXISTS imports (session_id TEXT PRIMARY KEY, digest TEXT NOT NULL) STRICT;
          CREATE TABLE finding_dispositions (run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE, finding_id TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('open','dismissed')), actor TEXT NOT NULL, changed_at TEXT NOT NULL, reason TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision >= 0), PRIMARY KEY(run_id,finding_id)) STRICT;`;

const runInputReferencesSchema = `ALTER TABLE runs ADD COLUMN snapshot_id TEXT REFERENCES snapshots(id);
          ALTER TABLE runs ADD COLUMN policy_hash TEXT REFERENCES policies(hash);
          UPDATE runs SET snapshot_id = json_extract(data, '$.snapshot.id'), policy_hash = json_extract(data, '$.policy.hash'), data = json_remove(data, '$.snapshot', '$.policy');
          CREATE TRIGGER required_run_input_insert BEFORE INSERT ON runs WHEN NEW.snapshot_id IS NULL OR NEW.policy_hash IS NULL BEGIN SELECT RAISE(ABORT, 'Run input references are required.'); END;
          CREATE TRIGGER immutable_run_input BEFORE UPDATE OF snapshot_id,policy_hash ON runs WHEN NEW.snapshot_id IS NOT OLD.snapshot_id OR NEW.policy_hash IS NOT OLD.policy_hash BEGIN SELECT RAISE(ABORT, 'Run input references are immutable.'); END;`;

const interactionsSchema =
	"CREATE TABLE interactions (session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE, revision INTEGER NOT NULL, data TEXT NOT NULL CHECK(json_valid(data))) STRICT;";

const createBaseSchema = (db: DatabaseSync) => {
	if (db.prepare("SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'").get()) {
		throw new Error("Unrecognized SQLite database; preserve it for inspection.");
	}
	db.exec(baseSchema);
};

const journalLegacySessions = (db: DatabaseSync) => {
	for (const id of sessionIds(db)) {
		const session = getSession(db, id);
		if (session && !db.prepare("SELECT id FROM runs WHERE id = ?").get(runKey(session))) journal(db, session, null, true);
	}
};

const insertRunDispositions = (db: DatabaseSync) => {
	for (const row of db.prepare("SELECT data FROM runs").all()) {
		if (typeof row.data !== "string") throw new Error("Invalid run.");
		const run = SessionSchema.parse(JSON.parse(row.data));
		for (const finding of run.findings) {
			db.prepare("INSERT OR IGNORE INTO finding_dispositions VALUES (?, ?, ?, ?, ?, ?, ?)").run(
				runKey(run),
				finding.id,
				finding.status,
				dispositionActor(finding.status),
				run.completedAt ?? run.createdAt,
				dispositionReason(finding.status),
				run.revision,
			);
		}
	}
};

const applySessionDispositions = (db: DatabaseSync) => {
	for (const id of sessionIds(db)) {
		const session = getSession(db, id);
		if (!session) continue;
		for (const finding of session.findings) {
			db.prepare("UPDATE finding_dispositions SET status = ?, actor = ?, reason = ?, revision = ? WHERE run_id = ? AND finding_id = ?").run(
				finding.status,
				dispositionActor(finding.status),
				dispositionReason(finding.status),
				session.revision,
				runKey(session),
				finding.id,
			);
		}
	}
};

const addFindingDispositions = (db: DatabaseSync) => {
	db.exec(dispositionsSchema);
	journalLegacySessions(db);
	insertRunDispositions(db);
	applySessionDispositions(db);
};

const assertLegacyRunsIntact = (db: DatabaseSync) => {
	for (const row of db.prepare("SELECT id,session_id,data FROM runs").all()) {
		if (typeof row.data !== "string") throw new Error("Invalid legacy run.");
		const run = SessionSchema.parse(JSON.parse(row.data));
		validateSessionIntegrity(run);
		if (
			runKey(run) !== row.id ||
			run.id !== row.session_id ||
			db.prepare("SELECT data FROM snapshots WHERE id = ?").get(run.snapshot.id)?.data !== JSON.stringify(run.snapshot) ||
			db.prepare("SELECT data FROM policies WHERE hash = ?").get(run.policy.hash)?.data !== JSON.stringify(run.policy)
		) {
			throw new Error("Legacy run immutable input is missing or modified.");
		}
	}
};

const moveRunInputsToReferences = (db: DatabaseSync) => {
	assertLegacyRunsIntact(db);
	db.exec(runInputReferencesSchema);
};

/** each migration moves the schema from `from` to `from + 1`; marker-only steps make older readers refuse newer history. */
export const migrations: Migration[] = [
	{ from: 0, apply: createBaseSchema },
	{ from: 1, apply: (db) => db.exec(durableSchema) },
	{ from: 2, apply: addFindingDispositions },
	{ from: 3, apply: moveRunInputsToReferences },
	{ from: 4, apply: (db) => db.exec(interactionsSchema) },
	// PR provenance and publication receipts
	{ from: 5 },
	{ from: 6 },
	{ from: 7 },
	{ from: 8 },
	// version 2 review prompt provenance
	{ from: 9 },
	// exact-match citation correction provenance
	{ from: 10 },
	// sessions reviewed through the Claude Code and Codex providers
	{ from: 11 },
];

export const schemaVersion = migrations.length;
