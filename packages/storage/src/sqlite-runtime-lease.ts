import type { DatabaseSync } from "node:sqlite";
import { hasErrorCode } from "./error-code";

const isAlive = (pid: number) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return !hasErrorCode(error, "ESRCH");
	}
};

export const assertNoLiveRuntime = (db: DatabaseSync, message: string) => {
	const owner = db.prepare("SELECT pid FROM runtime_lease WHERE id = 1").get();
	if (typeof owner?.pid === "number" && isAlive(owner.pid)) throw new Error(message);
};

export const claimRuntime = (db: DatabaseSync, token: string) => {
	assertNoLiveRuntime(db, "Another Hunkyard runtime owns this repository. Stop it before opening another runtime.");
	db.prepare("INSERT INTO runtime_lease VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET pid = excluded.pid, token = excluded.token").run(
		process.pid,
		token,
	);
};

export const releaseRuntime = (db: DatabaseSync, token: string) => {
	db.prepare("DELETE FROM runtime_lease WHERE token = ?").run(token);
};

export const ownsRuntime = (db: DatabaseSync, token: string | undefined) => {
	const owner = db.prepare("SELECT token FROM runtime_lease WHERE id = 1").get();
	return Boolean(token) && owner?.token === token;
};
