import type { SessionSummary } from "@hunkyard/domain";
import { isLive, sessionTitle } from "../workspace/session-text";

export type HistoryFilter = "all" | "active" | "completed" | "failed" | "pull-request";

const matchesFilter = (session: SessionSummary, filter: HistoryFilter) => {
	if (filter === "all") return true;
	if (filter === "active") return isLive(session.status);
	if (filter === "completed") return session.status === "completed";
	if (filter === "failed") return session.status === "failed" || session.status === "cancelled";
	return Boolean(session.snapshot.pullRequest);
};

const matchesQuery = (session: SessionSummary, needle: string) => {
	if (!needle) return true;
	const haystack = [sessionTitle(session), session.snapshot.scope ?? "", session.target.model, session.target.provider, ...session.snapshot.files]
		.join(" ")
		.toLowerCase();
	return haystack.includes(needle);
};

/** Filters reviews by status/kind and free-text query across title, files, scope and model. */
export const filterHistory = (sessions: readonly SessionSummary[], filter: HistoryFilter, query: string) => {
	const needle = query.trim().toLowerCase();
	return sessions.filter((session) => matchesFilter(session, filter) && matchesQuery(session, needle));
};

export const formatStorageBytes = (bytes: number) => {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
	return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};
