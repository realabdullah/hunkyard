import { chmod, lstat, mkdir, open } from "node:fs/promises";
import { dirname } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { FileSymbols } from "./symbols";

const cacheVersion = 1;
const schema = `
	CREATE TABLE IF NOT EXISTS blobs (oid TEXT PRIMARY KEY, version INTEGER NOT NULL, symbols TEXT NOT NULL) STRICT;
	CREATE TABLE IF NOT EXISTS trees (tree_oid TEXT PRIMARY KEY, entries TEXT NOT NULL, updated_at TEXT NOT NULL) STRICT;
`;

const hasCode = (error: unknown, code: string) => error instanceof Error && "code" in error && error.code === code;

const ensurePrivateDir = async (dir: string) => {
	await mkdir(dir, { recursive: true, mode: 0o700 });
	const stat = await lstat(dir);
	if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Code graph cache directory must not be a symlink.");
};

const ensurePrivateFile = async (file: string, required: boolean) => {
	try {
		const stat = await lstat(file);
		if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) throw new Error("Unsafe code graph cache file.");
		await chmod(file, 0o600);
	} catch (error) {
		if (!hasCode(error, "ENOENT") || required) throw error;
	}
};

const prepareFile = async (path: string) => {
	const dir = dirname(path);
	await ensurePrivateDir(dirname(dir));
	await ensurePrivateDir(dir);
	try {
		const handle = await open(path, "wx", 0o600);
		await handle.close();
	} catch (error) {
		if (!hasCode(error, "EEXIST")) throw error;
	}
	await ensurePrivateFile(path, true);
	await ensurePrivateFile(`${path}-wal`, false);
	await ensurePrivateFile(`${path}-shm`, false);
};

export type SymbolCache = {
	get: (oid: string) => FileSymbols | undefined;
	put: (items: { oid: string; symbols: FileSymbols }[]) => void;
	recordTree: (treeOid: string, entries: { path: string; oid: string }[]) => { reused: number; changed: number };
	close: () => void;
};

const readBlob = (db: DatabaseSync, oid: string): FileSymbols | undefined => {
	const row = db.prepare("SELECT version, symbols FROM blobs WHERE oid = ?").get(oid);
	if (!row || row.version !== cacheVersion || typeof row.symbols !== "string") return undefined;
	try {
		return JSON.parse(row.symbols) as FileSymbols;
	} catch {
		return undefined;
	}
};

const writeBlobs = (db: DatabaseSync, items: { oid: string; symbols: FileSymbols }[]) => {
	if (!items.length) return;
	const insert = db.prepare("INSERT OR REPLACE INTO blobs (oid, version, symbols) VALUES (?, ?, ?)");
	db.exec("BEGIN IMMEDIATE");
	try {
		for (const item of items) insert.run(item.oid, cacheVersion, JSON.stringify(item.symbols));
		db.exec("COMMIT");
	} catch (error) {
		db.exec("ROLLBACK");
		throw error;
	}
};

const diffAndStoreTree = (db: DatabaseSync, treeOid: string, entries: { path: string; oid: string }[]) => {
	const previous = db.prepare("SELECT entries FROM trees ORDER BY updated_at DESC LIMIT 1").get();
	const priorOids = new Set<string>();
	if (typeof previous?.entries === "string") {
		try {
			const parsed = JSON.parse(previous.entries) as { oid: string }[];
			for (const entry of parsed) priorOids.add(entry.oid);
		} catch {
			// Ignore malformed cached tree rows and rebuild from current entries.
		}
	}
	const compact = entries.map(({ path, oid }) => ({ path, oid }));
	db.prepare("INSERT OR REPLACE INTO trees (tree_oid, entries, updated_at) VALUES (?, ?, ?)").run(
		treeOid,
		JSON.stringify(compact),
		new Date().toISOString(),
	);
	const reused = compact.filter((entry) => priorOids.has(entry.oid)).length;
	return { reused, changed: compact.length - reused };
};

export const openSymbolCache = async (path: string): Promise<SymbolCache | null> => {
	try {
		await prepareFile(path);
		const { DatabaseSync } = await import("node:sqlite");
		const db = new DatabaseSync(path);
		db.exec("PRAGMA busy_timeout = 100; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;");
		db.exec(schema);
		return {
			get: (oid) => readBlob(db, oid),
			put: (items) => writeBlobs(db, items),
			recordTree: (treeOid, entries) => diffAndStoreTree(db, treeOid, entries),
			close: () => db.close(),
		};
	} catch {
		return null;
	}
};
