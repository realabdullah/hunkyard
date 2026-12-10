import {
	diffSections,
	emptyInteraction,
	type FindingStatus,
	type HandoffPayload,
	HandoffPayloadSchema,
	type HandoffStatusFilter,
	HandoffStatusFilterSchema,
	type HandoffVerdict,
	type Interaction,
	type ReviewSession,
	type ReviewSnapshot,
	redactSecrets,
	type Walkthrough,
} from "@hunkyard/domain";
import { effectiveStatus } from "./finding-status";

export type HandoffPromptItem = {
	file: string;
	line: number | null;
	side: "old" | "new";
	snippet: string | null;
	text: string;
};

export type BuildHandoffInput = {
	session: ReviewSession;
	interaction?: Interaction | null | undefined;
	notes?: Walkthrough["notes"] | undefined;
	fileOrder?: string[] | undefined;
	status?: HandoffStatusFilter | undefined;
	verdict?: Exclude<HandoffVerdict, "pending"> | undefined;
	summary?: string | undefined;
};

const maxSnippetChars = 100;
const hunkHeader = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;
const resolvedStatuses = new Set<FindingStatus>(["fixed", "dismissed", "stale"]);
const activeOpenStatuses = new Set<FindingStatus>(["open", "investigating", "reintroduced"]);

const clipSnippet = (text: string | null | undefined): string | null => {
	if (!text) return null;
	const firstLine = text
		.split(/\r?\n/)
		.map((line) => line.trim())
		.find(Boolean);
	if (!firstLine) return null;
	const safe = redactSecrets(firstLine);
	return safe.length > maxSnippetChars ? `${safe.slice(0, maxSnippetChars)}…` : safe;
};

const parseSectionLines = (patch: string) => {
	const oldLines = new Map<number, string>();
	const newLines = new Map<number, string>();
	let oldNo = 0;
	let newNo = 0;
	let inHunk = false;
	for (const line of patch.split("\n")) {
		const header = line.match(hunkHeader);
		if (header) {
			oldNo = Number(header[1]);
			newNo = Number(header[2]);
			inHunk = true;
			continue;
		}
		if (!inHunk) continue;
		const marker = line[0];
		const text = line.slice(1);
		if (marker === "+") {
			newLines.set(newNo, text);
			newNo += 1;
		} else if (marker === "-") {
			oldLines.set(oldNo, text);
			oldNo += 1;
		} else if (marker === " ") {
			oldLines.set(oldNo, text);
			newLines.set(newNo, text);
			oldNo += 1;
			newNo += 1;
		}
	}
	return { oldLines, newLines };
};

const createLineLookup = (snapshot: ReviewSnapshot) => {
	const oldDiff = new Map<string, Map<number, string>>();
	const newDiff = new Map<string, Map<number, string>>();
	for (const section of diffSections(snapshot)) {
		const { oldLines, newLines } = parseSectionLines(section.text);
		if (section.oldPath) oldDiff.set(section.oldPath, oldLines);
		if (section.newPath) newDiff.set(section.newPath, newLines);
	}
	const sources = new Map(snapshot.sources.map((entry) => [entry.oid, entry.text]));

	return (file: string, line: number | null, side: "old" | "new"): string | null => {
		if (line === null) return null;
		const fromDiff = side === "old" ? oldDiff.get(file)?.get(line) : newDiff.get(file)?.get(line);
		if (fromDiff !== undefined) return clipSnippet(fromDiff);
		const change = snapshot.changes.find((entry) => (side === "old" ? entry.oldPath : entry.newPath) === file);
		const oid = side === "old" ? change?.oldOid : change?.newOid;
		const text = oid ? sources.get(oid) : undefined;
		return clipSnippet(text?.split("\n")[line - 1]);
	};
};

const matchesStatusFilter = (status: FindingStatus, filter: HandoffStatusFilter): boolean => {
	if (resolvedStatuses.has(status)) return false;
	if (filter === "accepted") return status === "accepted";
	if (filter === "open") return status !== "accepted";
	return true;
};

const formatBullet = (item: HandoffPromptItem): string => {
	const where = item.line === null ? "Whole file" : `Line ${item.line}${item.side === "old" ? " (removed)" : ""}`;
	const snippet = clipSnippet(item.snippet);
	const code = snippet ? ` \`${snippet.replace(/`/g, "'")}\`` : "";
	const body = redactSecrets(item.text).replace(/\n/g, "\n  ");
	return `- ${where}${code}: ${body}`;
};

export const formatHandoffPrompt = ({
	files,
	items,
	verdict,
	summary,
	pendingOpenCount = 0,
}: {
	files: string[];
	items: HandoffPromptItem[];
	verdict: HandoffVerdict;
	summary: string;
	pendingOpenCount?: number | undefined;
}): string => {
	const count = `${files.length} file${files.length === 1 ? "" : "s"}`;
	const intro = redactSecrets(summary.trim());
	if (verdict === "approve") return [`I reviewed your changes (${count}) and approve them.`, intro].filter(Boolean).join("\n\n");
	if (verdict === "pending") {
		const pending = `${pendingOpenCount} open finding${pendingOpenCount === 1 ? "" : "s"}`;
		return [`No accepted findings or review notes are ready for handoff (${pending} awaiting review in Hunkyard).`, intro]
			.filter(Boolean)
			.join("\n\n");
	}
	const known = new Set(files);
	const extra = [...new Set(items.map((item) => item.file).filter((file) => !known.has(file)))].sort();
	const sections = [...files, ...extra].flatMap((path) => {
		const group = items.filter((item) => item.file === path).sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
		return group.length ? [[`## ${path}`, ...group.map(formatBullet)].join("\n")] : [];
	});
	return [
		`I reviewed your changes (${count}) and need the following changes before I accept them.`,
		intro,
		...sections,
		"Change only what these points ask for. When you are done, list which you addressed and anything you could not.",
	]
		.filter(Boolean)
		.join("\n\n");
};

const findingBulletText = (title: string, recommendation: string): string => {
	const safeTitle = redactSecrets(title.trim());
	const safeRecommendation = redactSecrets(recommendation.trim());
	const separator = /[.!?]$/.test(safeTitle) ? " " : ". ";
	return `${safeTitle}${separator}${safeRecommendation}`;
};

const resolveVerdict = ({
	verdict,
	hasItems,
	summary,
	statusFilter,
	openCount,
}: {
	verdict: Exclude<HandoffVerdict, "pending"> | undefined;
	hasItems: boolean;
	summary: string;
	statusFilter: HandoffStatusFilter;
	openCount: number;
}): HandoffVerdict => {
	if (verdict) return verdict;
	if (hasItems || summary.length > 0) return "request-changes";
	if (statusFilter === "accepted" && openCount > 0) return "pending";
	return "approve";
};

const summarizeStatuses = (statuses: FindingStatus[]) => {
	let accepted = 0;
	let open = 0;
	let fixed = 0;
	let dismissed = 0;
	for (const status of statuses) {
		if (status === "accepted") accepted += 1;
		else if (activeOpenStatuses.has(status)) open += 1;
		else if (status === "fixed") fixed += 1;
		else if (status === "dismissed") dismissed += 1;
	}
	return { accepted, open, fixed, dismissed };
};

/** builds both the concise Markdown agent-prompt and structured JSON payload for a review session. */
export const buildHandoff = (input: BuildHandoffInput): HandoffPayload => {
	const statusFilter = HandoffStatusFilterSchema.parse(input.status ?? "accepted");
	const state = input.interaction ?? emptyInteraction(input.session.id);
	const runId = input.session.runId ?? input.session.id;
	const lineAt = createLineLookup(input.session.snapshot);

	const resolved = input.session.findings.map((finding) => ({
		finding,
		status: effectiveStatus(state, runId, finding),
	}));
	const counts = summarizeStatuses(resolved.map((entry) => entry.status));

	const findings: HandoffPayload["findings"] = resolved
		.filter((entry) => matchesStatusFilter(entry.status, statusFilter))
		.map(({ finding, status }) => ({
			id: finding.id,
			file: finding.file,
			line: finding.line,
			side: finding.side,
			severity: finding.severity,
			status,
			title: redactSecrets(finding.title),
			explanation: redactSecrets(finding.explanation),
			evidence: redactSecrets(finding.evidence),
			recommendation: redactSecrets(finding.recommendation),
			snippet: lineAt(finding.file, finding.line, finding.side) ?? clipSnippet(finding.evidence),
		}));

	const notes: HandoffPayload["notes"] = (input.notes ?? state.walkthrough.notes)
		.filter((note) => note.snapshotId === input.session.snapshot.id)
		.map((note) => ({
			id: note.id,
			file: note.path,
			line: note.line,
			side: note.side,
			text: redactSecrets(note.text),
			snippet: lineAt(note.path, note.line, note.side),
			createdAt: note.createdAt,
		}));

	const files = input.fileOrder ?? input.session.snapshot.files;
	const summary = redactSecrets((input.summary ?? "").trim());
	const verdict = resolveVerdict({
		verdict: input.verdict,
		hasItems: findings.length > 0 || notes.length > 0,
		summary,
		statusFilter,
		openCount: counts.open,
	});
	const items: HandoffPromptItem[] = [
		...findings.map((finding) => ({
			file: finding.file,
			line: finding.line,
			side: finding.side,
			snippet: finding.snippet,
			text: findingBulletText(finding.title, finding.recommendation),
		})),
		...notes.map((note) => ({
			file: note.file,
			line: note.line,
			side: note.side,
			snippet: note.snippet,
			text: note.text,
		})),
	];
	const prompt = formatHandoffPrompt({ files, items, verdict, summary, pendingOpenCount: counts.open });

	return HandoffPayloadSchema.parse({
		version: 1,
		sessionId: input.session.id,
		runId,
		snapshotId: input.session.snapshot.id,
		scope: input.session.snapshot.scope,
		statusFilter,
		verdict,
		summary,
		counts: { files: files.length, findings: findings.length, notes: notes.length, ...counts },
		findings,
		notes,
		prompt,
	});
};
