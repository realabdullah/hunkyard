import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { chmod, copyFile, link, lstat, mkdir, realpath, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { InteractionSchema } from "@hunkyard/domain";
import { hasErrorCode } from "./error-code";
import { createSqliteSessionStore } from "./sqlite";
import { withDatabase } from "./sqlite-database";
import { schemaVersion } from "./sqlite-migrations";
import { readRun } from "./sqlite-runs";
import { RetiredProviderError, sessionIds, sessionRepoRoot } from "./sqlite-sessions";

const verifyBackupRuns = (db: DatabaseSync) => {
	for (const row of db.prepare("SELECT * FROM runs").all()) {
		try {
			readRun(db, row);
		} catch (error) {
			if (error instanceof RetiredProviderError) continue;
			throw error;
		}
	}
};

const verifyBackup = (db: DatabaseSync, root: string) => {
	if (db.prepare("PRAGMA user_version").get()?.user_version !== schemaVersion) {
		throw new Error(`Recovery requires a schema ${schemaVersion} backup. Preserve older backups and use their matching release.`);
	}
	if (db.prepare("PRAGMA quick_check").get()?.quick_check !== "ok" || db.prepare("PRAGMA foreign_key_check").all().length) {
		throw new Error("Backup failed SQLite integrity checks.");
	}
	for (const id of sessionIds(db, "Invalid backup session.")) {
		if (sessionRepoRoot(db, id) !== root) throw new Error("Backup belongs to another repository path. Restore at the original path.");
	}
	verifyBackupRuns(db);
	for (const row of db.prepare("SELECT data FROM interactions").all()) {
		if (typeof row.data !== "string") throw new Error("Invalid backup interaction.");
		InteractionSchema.parse(JSON.parse(row.data));
	}
};

const prepareRecoveredDatabase = (path: string, root: string) => {
	const db = new DatabaseSync(path);
	try {
		verifyBackup(db, root);
		db.exec("DELETE FROM runtime_lease; PRAGMA journal_mode = DELETE;");
	} finally {
		db.close();
	}
};

const assertRegularFile = async (file: string) => {
	const stat = await lstat(file);
	if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) throw new Error("Recovery files must be regular files without links.");
};

const assertNoHistory = async (directory: string) => {
	const exists = await lstat(directory).then(
		() => true,
		(error: unknown) => {
			if (!hasErrorCode(error, "ENOENT")) throw error;
			return false;
		},
	);
	if (exists) throw new Error("Restore requires absent .hunkyard/sqlite. Stop Hunkyard and move existing history aside first.");
};

export const backupHistory = async (root: string, destination: string) => {
	const path = resolve(destination);
	const temporary = join(await realpath(dirname(path)), `.hunkyard-backup-${randomUUID()}`);
	try {
		await withDatabase(root, (db) => db.prepare("VACUUM INTO ?").run(temporary));
		prepareRecoveredDatabase(temporary, root);
		await chmod(temporary, 0o600);
		// a hardlink publishes exclusively: an existing destination is never followed or overwritten
		await link(temporary, path);
		return { path, includesSource: true, excludesProviderCredentials: true };
	} finally {
		await rm(temporary, { force: true });
	}
};

const recoverRuntimeState = async (root: string) => {
	const store = createSqliteSessionStore(root);
	const lease = await store.acquireRuntime();
	try {
		return { restored: (await store.list()).length, interrupted: await store.recover() };
	} finally {
		await lease.release();
	}
};

export const restoreHistory = async (root: string, source: string) => {
	await assertRegularFile(source);
	const parent = join(root, ".hunkyard");
	await mkdir(parent, { recursive: true, mode: 0o700 });
	if ((await lstat(parent)).isSymbolicLink()) throw new Error("Unsafe recovery directory.");
	const directory = join(parent, "sqlite");
	await assertNoHistory(directory);
	const staging = join(parent, `recovery-${randomUUID()}`);
	await mkdir(staging, { mode: 0o700 });
	try {
		const path = join(staging, "history.db");
		await copyFile(source, path, constants.COPYFILE_EXCL);
		await chmod(path, 0o600);
		prepareRecoveredDatabase(path, root);
		// mkdir is exclusive, so a concurrent server or restore is never overwritten
		await mkdir(directory, { mode: 0o700 });
		await copyFile(path, join(directory, "history.db"), constants.COPYFILE_EXCL);
		await chmod(join(directory, "history.db"), 0o600);
		return await recoverRuntimeState(root);
	} finally {
		await rm(staging, { recursive: true, force: true });
	}
};
