import type { Interaction, ReviewSession } from "@hunkyard/domain";
import { runKey } from "./sqlite-journal";

type HistorySources = {
	runs: (id: string) => Promise<ReviewSession[]>;
	session: (id: string) => Promise<ReviewSession | null>;
	interaction: (id: string) => Promise<Interaction>;
};

const runSummary = (run: ReviewSession) => {
	return {
		id: runKey(run),
		status: run.status,
		createdAt: run.createdAt,
		completedAt: run.completedAt,
		snapshotId: run.snapshot.id,
		fileCount: run.snapshot.files.length,
		findingCount: run.findings.length,
		provider: run.target.provider,
		privacy: run.target.privacy,
	};
};

export const exportHistory = async (sources: HistorySources, id: string, redact: boolean) => {
	const history = await sources.runs(id);
	if (!history.length) throw new Error("Session not found.");
	if (redact) return { version: 1, redacted: true, sessionId: id, runs: history.map(runSummary) };
	return {
		version: 1,
		redacted: false,
		session: await sources.session(id),
		runs: history,
		interaction: await sources.interaction(id),
	};
};
