import { randomUUID } from "node:crypto";
import { link, lstat, mkdir, open, readdir, readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { type ReviewSession, SessionSchema } from "@hunkyard/domain";
import { hasErrorCode } from "./error-code";
import { validateSessionIntegrity } from "./session-validation";
import { validateSnapshot } from "./snapshot-validation";

export type SessionStore = {
	save(session: ReviewSession): Promise<void>;
	get(id: string): Promise<ReviewSession | null>;
	list(): Promise<ReviewSession[]>;
};

const sessionId = /^[0-9a-f-]{36}$/i;
const sessionFile = /^[0-9a-f-]{36}\.json$/i;

const privateDirectory = async (path: string) => {
	await mkdir(path, { recursive: true, mode: 0o700 });
	const stat = await lstat(path);
	if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Review storage directory must not be a symlink.");
};

const readStorageFile = async (path: string): Promise<string> => {
	const stat = await lstat(path);
	if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > 40 * 1024 * 1024) {
		throw new Error("Unsafe or oversized review storage file.");
	}
	return readFile(path, "utf8");
};

const writeAtomically = async (path: string, data: string, { immutable = false } = {}) => {
	const temp = `${path}.${randomUUID()}.tmp`;
	try {
		const handle = await open(temp, "wx", 0o600);
		try {
			await handle.writeFile(data);
			await handle.sync();
		} finally {
			await handle.close();
		}
		if (immutable) await link(temp, path);
		else await rename(temp, path);
	} finally {
		await rm(temp, { force: true });
	}
};

const readOrNull = async (path: string) => {
	try {
		return await readStorageFile(path);
	} catch (error) {
		if (hasErrorCode(error, "ENOENT")) return null;
		throw error;
	}
};

const readFrozenSnapshot = async (path: string) => {
	try {
		return validateSnapshot(JSON.parse(await readStorageFile(path)));
	} catch (error) {
		if (hasErrorCode(error, "ENOENT")) throw new Error("Immutable snapshot is missing; review history cannot be verified.");
		throw error;
	}
};

const writeFrozenSnapshot = async (path: string, data: string) => {
	try {
		await writeAtomically(path, data, { immutable: true });
	} catch (error) {
		if (!hasErrorCode(error, "EEXIST")) throw error;
		if ((await readStorageFile(path)) !== data) throw new Error("An immutable snapshot cannot be replaced.");
	}
};

const lockSession = async (lock: string) => {
	try {
		await mkdir(lock);
	} catch {
		throw new Error("Session is locked by another writer; retry or inspect a stale lock.");
	}
};

const assertSameProvenance = (current: ReviewSession | null, session: ReviewSession) => {
	if (!current) return;
	if (
		current.target.repository !== session.target.repository ||
		JSON.stringify(current.target) !== JSON.stringify(session.target) ||
		JSON.stringify(current.policy) !== JSON.stringify(session.policy) ||
		current.snapshot.id !== session.snapshot.id
	) {
		throw new Error("Session provenance cannot be changed.");
	}
};

export const createFileSessionStore = (root: string): SessionStore => {
	const parent = join(root, ".hunkyard");
	const sessions = join(parent, "sessions-v2");
	const snapshots = join(parent, "snapshots-v2");

	const prepare = async () => {
		await privateDirectory(parent);
		await privateDirectory(sessions);
		await privateDirectory(snapshots);
	};

	const get = async (id: string): Promise<ReviewSession | null> => {
		if (!sessionId.test(id)) return null;
		await prepare();
		const content = await readOrNull(join(sessions, `${id}.json`));
		if (content === null) return null;
		const session = SessionSchema.parse(JSON.parse(content));
		if (session.id !== id) throw new Error("Session ID does not match its storage filename.");
		validateSessionIntegrity(session);
		const frozen = await readFrozenSnapshot(join(snapshots, `${session.snapshot.id}.json`));
		if (JSON.stringify(frozen) !== JSON.stringify(session.snapshot)) throw new Error("Persisted snapshot was modified.");
		return session;
	};

	const save = async (input: ReviewSession) => {
		const session = SessionSchema.parse(input);
		validateSessionIntegrity(session);
		await prepare();
		const lock = join(sessions, `${session.id}.lock`);
		await lockSession(lock);
		try {
			const current = await get(session.id);
			if ((current ? current.revision + 1 : 0) !== session.revision) throw new Error("Session revision conflict. Reload before changing it.");
			await writeFrozenSnapshot(join(snapshots, `${session.snapshot.id}.json`), JSON.stringify(session.snapshot));
			assertSameProvenance(current, session);
			await writeAtomically(join(sessions, `${session.id}.json`), JSON.stringify(session));
		} finally {
			await rm(lock, { recursive: true });
		}
	};

	const list = async () => {
		await prepare();
		const names = (await readdir(sessions)).filter((name) => sessionFile.test(name));
		const stored = await Promise.all(names.map((name) => get(name.slice(0, -5))));
		return stored.filter((session): session is ReviewSession => session !== null).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
	};

	return { get, save, list };
};
