import { createHash } from "node:crypto";
import { lstat, readdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { ReviewSession } from "@hunkyard/domain";
import { hasErrorCode } from "./error-code";
import { createFileSessionStore } from "./file-store";
import { transaction, withDatabase } from "./sqlite-database";
import { journal } from "./sqlite-journal";
import { assertNoLiveRuntime } from "./sqlite-runtime-lease";
import { getSession, writeSession } from "./sqlite-sessions";

type ImportCounts = { imported: number; unchanged: number };
type SourceSession = { session: ReviewSession; digest: string };

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

const historyFiles = async (root: string) => {
	try {
		const source = join(root, ".hunkyard", "sessions-v2");
		const stat = await lstat(source);
		if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("History directory must not be a symlink.");
		return await readdir(source);
	} catch (error) {
		if (!hasErrorCode(error, "ENOENT")) throw error;
		return [];
	}
};

/** validates every JSON history record before any destination opens; inputs are never modified or deleted. */
export const sourceHistory = async (root: string): Promise<SourceSession[]> => {
	const files = await historyFiles(root);
	if (files.some((file) => file.endsWith(".json") && !/^[0-9a-f-]{36}\.json$/i.test(file))) {
		throw new Error("Unrecognized JSON history filename; inspect it before migration.");
	}
	if (files.some((file) => file.endsWith(".lock"))) {
		throw new Error("JSON history has a writer lock; stop writers and inspect stale locks before migration.");
	}
	const sessions = files.length ? await createFileSessionStore(root).list() : [];
	return sessions.map((session) => ({ session, digest: sha256(JSON.stringify(session)) }));
};

const importedDigest = (db: DatabaseSync, sessionId: string) => db.prepare("SELECT digest FROM imports WHERE session_id = ?").get(sessionId)?.digest;

export const assertHistoryImported = async (root: string) => {
	const sources = await sourceHistory(root);
	if (!sources.length) return;
	await withDatabase(root, (db) => {
		for (const { session, digest } of sources) {
			if (importedDigest(db, session.id) !== digest) {
				throw new Error("JSON history has not been migrated or changed since migration. Run migrate-history before opening Hunkyard.");
			}
		}
	});
};

const importSession = (db: DatabaseSync, root: string, { session, digest }: SourceSession, counts: ImportCounts) => {
	if (session.snapshot.repoRoot !== root || ![root, sha256(root)].includes(session.target.repository)) {
		throw new Error("History belongs to another repository; repository move migration is not supported yet.");
	}
	const previousDigest = importedDigest(db, session.id);
	if (previousDigest === digest) {
		counts.unchanged++;
		return;
	}
	if (previousDigest) throw new Error("Migration conflicts with previously imported JSON history. Neither copy was overwritten.");
	const current = getSession(db, session.id);
	if (current && JSON.stringify(current) !== JSON.stringify(session)) {
		throw new Error("Migration conflicts with SQLite history. Neither copy was overwritten.");
	}
	if (current) counts.unchanged += 1;
	else {
		writeSession(db, session);
		journal(db, session, null);
		counts.imported += 1;
	}
	db.prepare("INSERT INTO imports VALUES (?, ?)").run(session.id, digest);
};

export const migrateFileHistory = async (repoRoot: string): Promise<ImportCounts> => {
	const root = await realpath(repoRoot);
	const sources = await sourceHistory(root);
	return withDatabase(root, (db) =>
		transaction(db, () => {
			const counts = { imported: 0, unchanged: 0 };
			assertNoLiveRuntime(db, "Stop the running Hunkyard runtime before migrating history.");
			for (const source of sources) importSession(db, root, source, counts);
			return counts;
		}),
	);
};
