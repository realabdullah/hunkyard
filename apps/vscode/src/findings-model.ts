import type { Finding, ReviewSession } from "@hunkyard/domain";

export type FingerprintCell = "n" | "a" | "d" | "h" | "m" | "l";

export type FindingTone = "high" | "medium" | "low";

export type ViewFinding = {
	id: string;
	title: string;
	tone: FindingTone;
	line: number;
	side: Finding["side"];
	explanation: string;
	recommendation: string;
	model: string;
	verified: boolean;
	reviewers: string;
};

export type ViewFile = {
	order: number;
	path: string;
	dir: string;
	name: string;
	added: number;
	removed: number;
	cells: FingerprintCell[];
	findings: ViewFinding[];
};

export type FindingsViewState = {
	busy: boolean;
	session?: {
		id: string;
		scope: string;
		privacy: "local-only" | "cloud-allowed";
		provider: string;
		model: string;
		totalFindings: number;
		files: ViewFile[];
	};
};

export type WebviewAction = { type: "review" } | { type: "history" } | { type: "clear" } | { type: "openFinding"; id: string };

const severityRank: Record<Finding["severity"], number> = {
	critical: 0,
	high: 0,
	major: 0,
	medium: 1,
	low: 2,
	minor: 2,
	info: 2,
};
const severityTone: Record<Finding["severity"], FindingTone> = {
	critical: "high",
	high: "high",
	major: "high",
	medium: "medium",
	low: "low",
	minor: "low",
	info: "low",
};
const severityCell: Record<Finding["severity"], FingerprintCell> = {
	critical: "h",
	high: "h",
	major: "h",
	medium: "m",
	low: "l",
	minor: "l",
	info: "l",
};

const splitPath = (path: string) => {
	const index = path.lastIndexOf("/");
	if (index < 0) return { dir: "", name: path };
	return { dir: path.slice(0, index + 1), name: path.slice(index + 1) };
};

type FileDiffStat = { added: number; removed: number; marks: FingerprintCell[] };

const recordDiffLine = (entry: FileDiffStat, line: string) => {
	if (line.startsWith("+")) {
		entry.added += 1;
		entry.marks.push("a");
		return;
	}
	if (line.startsWith("-")) {
		entry.removed += 1;
		entry.marks.push("d");
		return;
	}
	if (line.startsWith(" ")) entry.marks.push("n");
};

const diffStatsFor = (diff: string) => {
	const stats = new Map<string, FileDiffStat>();
	let current: FileDiffStat | undefined;
	for (const line of diff.split("\n")) {
		if (line.startsWith("+++ b/")) {
			const path = line.slice(6);
			current = stats.get(path) ?? { added: 0, removed: 0, marks: [] };
			stats.set(path, current);
			continue;
		}
		if (!current || line.startsWith("+++") || line.startsWith("---")) continue;
		recordDiffLine(current, line);
	}
	return stats;
};

const compressFingerprint = (marks: FingerprintCell[], fileFindings: Finding[]): FingerprintCell[] => {
	const base = marks.length > 0 ? marks : (["n"] as FingerprintCell[]);
	const slots = Math.min(18, Math.max(5, base.length));
	const cells: FingerprintCell[] = [];
	for (let index = 0; index < slots; index += 1) {
		const start = Math.floor((index * base.length) / slots);
		const end = Math.max(start + 1, Math.floor(((index + 1) * base.length) / slots));
		const slice = base.slice(start, end);
		cells.push(slice.includes("a") ? "a" : slice.includes("d") ? "d" : "n");
	}
	for (const finding of fileFindings) {
		const slot = Math.min(cells.length - 1, Math.floor((finding.line % 100) / (100 / cells.length)));
		cells[slot] = severityCell[finding.severity];
	}
	return cells;
};

const toViewFinding = (finding: Finding): ViewFinding => {
	const reviewers = finding.attributions?.map((entry) => entry.agent).join(", ") || finding.provider;
	return {
		id: finding.id,
		title: finding.title,
		tone: severityTone[finding.severity],
		line: finding.line,
		side: finding.side,
		explanation: finding.explanation,
		recommendation: finding.recommendation,
		model: finding.model,
		verified: Boolean(finding.verified),
		reviewers,
	};
};

export const buildFindingsViewState = (session: ReviewSession | undefined, busy: boolean): FindingsViewState => {
	if (!session) return { busy };
	const stats = diffStatsFor(session.snapshot.diff);
	const byFile = new Map<string, Finding[]>();
	for (const finding of session.findings) {
		const list = byFile.get(finding.file) ?? [];
		list.push(finding);
		byFile.set(finding.file, list);
	}
	const paths = new Set<string>([
		...byFile.keys(),
		...session.snapshot.changes.map((change) => change.newPath ?? change.oldPath ?? "").filter(Boolean),
	]);
	const sorted = [...paths].sort((a, b) => {
		const af = byFile.get(a) ?? [];
		const bf = byFile.get(b) ?? [];
		if (Boolean(af.length) !== Boolean(bf.length)) return af.length ? -1 : 1;
		const aTop = Math.min(...af.map((item) => severityRank[item.severity]), 3);
		const bTop = Math.min(...bf.map((item) => severityRank[item.severity]), 3);
		if (aTop !== bTop) return aTop - bTop;
		return a.localeCompare(b);
	});
	const files: ViewFile[] = sorted.map((path, index) => {
		const { dir, name } = splitPath(path);
		const entry = stats.get(path) ?? { added: 0, removed: 0, marks: [] };
		const fileFindings = [...(byFile.get(path) ?? [])].sort((a, b) => severityRank[a.severity] - severityRank[b.severity] || a.line - b.line);
		return {
			order: index + 1,
			path,
			dir,
			name,
			added: entry.added,
			removed: entry.removed,
			cells: compressFingerprint(entry.marks, fileFindings),
			findings: fileFindings.map(toViewFinding),
		};
	});
	return {
		busy,
		session: {
			id: session.id,
			scope: session.snapshot.scope,
			privacy: session.target.privacy,
			provider: session.target.provider,
			model: session.target.model,
			totalFindings: session.findings.length,
			files,
		},
	};
};

export const parseWebviewAction = (message: unknown): WebviewAction | undefined => {
	if (!message || typeof message !== "object" || !("type" in message)) return undefined;
	const kind = (message as { type?: unknown }).type;
	if (kind === "review" || kind === "history" || kind === "clear") return { type: kind };
	if (kind === "openFinding" && "id" in message) {
		const id = (message as { id?: unknown }).id;
		if (typeof id === "string" && id.trim().length > 0) return { type: "openFinding", id };
	}
	return undefined;
};
