import {
	type DismissReason,
	type Finding,
	type FindingDraft,
	findingKey,
	type Interaction,
	type ReviewSession,
	type ReviewSnapshot,
} from "@hunkyard/domain";
import type { SessionStore } from "./ports";

export type DismissedPrecedent = {
	sessionId: string;
	runId: string;
	finding: Finding;
	reason: DismissReason;
	createdAt: string;
};

export type SuppressedRecord = NonNullable<ReviewSession["suppressedFindings"]>[number];

const stopWords = new Set(["the", "and", "for", "with", "that", "this", "from", "into", "when", "will", "not", "can", "may", "are", "was", "has"]);

const normalizeTitle = (title: string) =>
	title
		.toLowerCase()
		.replace(/[`'"]/g, "")
		.replace(/\bline\s+\d+\b/g, "")
		.replace(/\s+/g, " ")
		.trim();

const rootTokens = (finding: Pick<FindingDraft, "title" | "explanation">) =>
	new Set(
		`${finding.title} ${finding.explanation}`
			.toLowerCase()
			.split(/[^a-z0-9_]+/)
			.filter((word) => word.length >= 3 && !stopWords.has(word)),
	);

const tokenSimilarity = (left: Set<string>, right: Set<string>) => {
	if (!left.size || !right.size) return 0;
	let shared = 0;
	for (const token of left) if (right.has(token)) shared += 1;
	return shared / (left.size + right.size - shared);
};

const evidenceMatch = (left: string, right: string) => {
	const a = left.trim();
	const b = right.trim();
	if (!a || !b) return false;
	return a === b || (Math.min(a.length, b.length) >= 6 && (a.includes(b) || b.includes(a)));
};

const sessionPaths = (snapshot: ReviewSnapshot) =>
	new Set([
		...snapshot.files,
		...snapshot.changes.flatMap((change) => [change.oldPath, change.newPath]).filter((path): path is string => path !== null),
	]);

const runKey = (session: ReviewSession) => session.runId ?? session.id;

const latestUserTransitions = (interaction: Interaction | undefined) => {
	const map = new Map<string, Interaction["transitions"][number]>();
	for (const entry of interaction?.transitions ?? []) {
		if (entry.actor === "user") map.set(`${entry.runId}:${entry.findingId}`, entry);
	}
	return map;
};

const collectRunDecisions = (
	otherId: string,
	run: ReviewSession,
	interaction: Interaction | undefined,
	transitions: Map<string, Interaction["transitions"][number]>,
	dismissed: DismissedPrecedent[],
	accepted: { finding: Finding; createdAt: string }[],
) => {
	const runId = runKey(run);
	for (const finding of run.findings) {
		const latest = transitions.get(`${runId}:${finding.id}`);
		if (latest) {
			if (latest.to === "dismissed" && latest.reason && latest.reason !== "duplicate") {
				dismissed.push({ sessionId: otherId, runId, finding, reason: latest.reason, createdAt: latest.createdAt });
			} else if (latest.to === "accepted" || latest.to === "fixed") {
				accepted.push({ finding, createdAt: latest.createdAt });
			}
		} else if (!interaction && finding.status === "dismissed") {
			dismissed.push({ sessionId: otherId, runId, finding, reason: "false-positive", createdAt: run.completedAt ?? run.createdAt });
		}
	}
};

const isSuperseded = (item: DismissedPrecedent, accepted: { finding: Finding; createdAt: string }[]) =>
	accepted.some(
		(entry) =>
			entry.createdAt > item.createdAt &&
			entry.finding.file === item.finding.file &&
			entry.finding.side === item.finding.side &&
			(findingKey(entry.finding) === findingKey(item.finding) || evidenceMatch(entry.finding.evidence, item.finding.evidence)),
	);

/** retrieves active user-dismissed findings from earlier sessions touching the same files. */
export const collectDismissedPrecedents = async (store: SessionStore, session: ReviewSession): Promise<DismissedPrecedent[]> => {
	const targetFiles = sessionPaths(session.snapshot);
	const sessions = (await store.list()).filter((entry) => entry.id !== session.id);
	const dismissed: DismissedPrecedent[] = [];
	const accepted: { finding: Finding; createdAt: string }[] = [];
	for (const other of sessions) {
		if (![...sessionPaths(other.snapshot)].some((path) => targetFiles.has(path))) continue;
		const runs = store.runs ? await store.runs(other.id) : [other];
		const interaction = store.interaction ? await store.interaction(other.id) : undefined;
		const transitions = latestUserTransitions(interaction);
		for (const run of runs) {
			if (run.status === "completed") collectRunDecisions(other.id, run, interaction, transitions, dismissed, accepted);
		}
	}
	const active = dismissed.filter((item) => !isSuperseded(item, accepted)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
	const seen = new Set<string>();
	return active
		.filter((item) => {
			const key = `${item.finding.file}:${item.finding.side}:${normalizeTitle(item.finding.title)}:${item.finding.evidence.trim()}`;
			if (seen.has(key)) return false;
			seen.add(key);
			return true;
		})
		.slice(0, 50);
};

const sameTargetFile = (snapshot: ReviewSnapshot, candidateFile: string, precedentFile: string) => {
	if (candidateFile === precedentFile) return true;
	return snapshot.changes.some((change) => change.status === "R" && change.newPath === candidateFile && change.oldPath === precedentFile);
};

export const matchDismissedPrecedent = (
	snapshot: ReviewSnapshot,
	candidate: FindingDraft,
	precedents: DismissedPrecedent[],
): DismissedPrecedent | null => {
	for (const precedent of precedents) {
		if (candidate.side !== precedent.finding.side || !sameTargetFile(snapshot, candidate.file, precedent.finding.file)) continue;
		if (findingKey(candidate) === findingKey(precedent.finding)) return precedent;
		const sameEvidence = evidenceMatch(candidate.evidence, precedent.finding.evidence);
		const sameTitle = normalizeTitle(candidate.title) === normalizeTitle(precedent.finding.title);
		if (sameTitle && (sameEvidence || Math.abs(candidate.line - precedent.finding.line) <= 10)) return precedent;
		if (sameEvidence && tokenSimilarity(rootTokens(candidate), rootTokens(precedent.finding)) >= 0.35) return precedent;
	}
	return null;
};

export const suppressFindings = <T extends FindingDraft>(
	snapshot: ReviewSnapshot,
	drafts: T[],
	precedents: DismissedPrecedent[],
): { kept: T[]; suppressed: SuppressedRecord[] } => {
	if (!precedents.length) return { kept: drafts, suppressed: [] };
	const kept: T[] = [];
	const suppressed: SuppressedRecord[] = [];
	for (const draft of drafts) {
		const matched = matchDismissedPrecedent(snapshot, draft, precedents);
		if (!matched) {
			kept.push(draft);
			continue;
		}
		suppressed.push({
			file: draft.file,
			line: draft.line,
			side: draft.side,
			title: draft.title,
			reason: matched.reason,
			sourceSessionId: matched.sessionId,
			sourceRunId: matched.runId,
			sourceFindingId: matched.finding.id,
		});
	}
	return { kept, suppressed };
};

export const precedentHints = (precedents: DismissedPrecedent[]) =>
	precedents.map((entry) => ({
		file: entry.finding.file,
		line: entry.finding.line,
		side: entry.finding.side,
		title: entry.finding.title,
		evidence: entry.finding.evidence,
		reason: entry.reason,
	}));
