import { chmod, lstat, mkdir, open } from "node:fs/promises";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { hasErrorCode } from "./error-code";
import { migrations, schemaVersion } from "./sqlite-migrations";

const userVersion = (db: DatabaseSync) => db.prepare("PRAGMA user_version").get()?.user_version;

const privateDirectory = async (path: string) => {
	await mkdir(path, { recursive: true, mode: 0o700 });
	const stat = await lstat(path);
	if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Review storage directory must not be a symlink.");
};

const createIfMissing = async (path: string) => {
	try {
		const handle = await open(path, "wx", 0o600);
		await handle.close();
	} catch (error) {
		if (!hasErrorCode(error, "EEXIST")) throw error;
	}
};

const restrictFile = async (file: string, required: boolean) => {
	try {
		const stat = await lstat(file);
		if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) throw new Error("Unsafe SQLite storage file.");
		await chmod(file, 0o600);
	} catch (error) {
		if (!hasErrorCode(error, "ENOENT") || required) throw error;
	}
};

const prepareDatabaseFile = async (root: string) => {
	const parent = join(root, ".hunkyard");
	const dir = join(parent, "sqlite");
	await privateDirectory(parent);
	await privateDirectory(dir);
	await chmod(dir, 0o700);
	const path = join(dir, "history.db");
	await createIfMissing(path);
	await restrictFile(path, true);
	await restrictFile(`${path}-wal`, false);
	await restrictFile(`${path}-shm`, false);
	return path;
};

export const transaction = <T>(db: DatabaseSync, operation: () => T): T => {
	db.exec("BEGIN IMMEDIATE");
	try {
		const result = operation();
		db.exec("COMMIT");
		return result;
	} catch (error) {
		db.exec("ROLLBACK");
		throw error;
	}
};

const migrate = (db: DatabaseSync) => {
	for (const { from, apply } of migrations) {
		if (userVersion(db) !== from) continue;
		transaction(db, () => {
			// another process may have migrated before this one took the writer lock
			if (userVersion(db) !== from) return;
			apply?.(db);
			db.exec(`PRAGMA user_version = ${from + 1}`);
			db.prepare("INSERT INTO migrations VALUES (?, ?)").run(from + 1, new Date().toISOString());
		});
	}
};

const openDatabase = (db: DatabaseSync) => {
	db.exec("PRAGMA busy_timeout = 100; PRAGMA foreign_keys = ON; PRAGMA synchronous = FULL;");
	const version = userVersion(db);
	if (typeof version !== "number" || version > schemaVersion)
		throw new Error("Unsupported SQLite schema version; use a compatible Hunkyard version.");
	db.exec("PRAGMA journal_mode = WAL");
	migrate(db);
	if (db.prepare("PRAGMA quick_check").get()?.quick_check !== "ok")
		throw new Error("SQLite integrity check failed. Preserve the database for recovery.");
	const migration = db.prepare("SELECT version FROM migrations ORDER BY version DESC LIMIT 1").get();
	if (migration?.version !== schemaVersion) throw new Error("SQLite migration history does not match its schema version.");
};

export const withDatabase = async <T>(root: string, operation: (db: DatabaseSync) => T): Promise<T> => {
	const path = await prepareDatabaseFile(root);
	const { DatabaseSync } = await import("node:sqlite");
	const db = new DatabaseSync(path);
	try {
		openDatabase(db);
		return operation(db);
	} catch (error) {
		if (error instanceof Error && /database (?:is )?locked|database is busy/i.test(error.message)) {
			throw new Error("SQLite storage is busy; retry after the other writer finishes.");
		}
		throw error;
	} finally {
		db.close();
	}
};
