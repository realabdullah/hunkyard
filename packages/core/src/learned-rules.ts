import {
	type ApprovedLearnedRule,
	type DismissReason,
	type Finding,
	type Interaction,
	type LearnedRuleSuggestion,
	learnedRuleId,
	type ReviewSession,
} from "@hunkyard/domain";

export type SessionHistoryEntry = { runs: ReviewSession[]; interaction: Interaction };

type DismissedItem = {
	finding: Finding;
	reason: Exclude<DismissReason, "duplicate">;
	createdAt: string;
};

type Cluster = {
	reason: Exclude<DismissReason, "duplicate">;
	normalizedTitle: string;
	tokens: Set<string>;
	items: DismissedItem[];
};

const stopWords = new Set(["the", "and", "for", "with", "that", "this", "from", "into", "when", "will", "not", "can", "may", "are", "was", "has"]);

const reasonPhrases: Record<Exclude<DismissReason, "duplicate">, string> = {
	preference: "treated as a style preference",
	"false-positive": "previously dismissed as false positive",
	"accepted-risk": "treated as accepted risk",
	"out-of-scope": "treated as out of scope",
};

const normalizeTitle = (title: string) =>
	title
		.toLowerCase()
		.replace(/[`'"]/g, "")
		.replace(/\bline\s+\d+\b/g, "")
		.replace(/\s+/g, " ")
		.trim();

const patternTokens = (finding: Pick<Finding, "title" | "explanation">) =>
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

const runKey = (session: ReviewSession) => session.runId ?? session.id;

const isOverturned = (
	interaction: Interaction,
	runId: string,
	findingId: string,
	latestByFinding: Map<string, Interaction["transitions"][number]>,
) => {
	let currentRunId = runId;
	let currentFindingId = findingId;
	const seen = new Set<string>();
	for (;;) {
		const visitKey = `${currentRunId}:${currentFindingId}`;
		if (seen.has(visitKey)) return false;
		seen.add(visitKey);
		const next = interaction.comparisons.find((entry) => entry.previousRunId === currentRunId && entry.oldFindingId === currentFindingId);
		if (!next?.newFindingId) return false;
		const latest = latestByFinding.get(`${next.runId}:${next.newFindingId}`);
		if (latest && latest.to !== "dismissed") return true;
		currentRunId = next.runId;
		currentFindingId = next.newFindingId;
	}
};

const latestUserTransitions = (interaction: Interaction) => {
	const map = new Map<string, Interaction["transitions"][number]>();
	for (const entry of interaction.transitions) {
		if (entry.actor === "user") map.set(`${entry.runId}:${entry.findingId}`, entry);
	}
	return map;
};

const collectDismissalsFromSession = ({ runs, interaction }: SessionHistoryEntry): DismissedItem[] => {
	const latestByFinding = latestUserTransitions(interaction);
	const items: DismissedItem[] = [];
	for (const run of runs) {
		if (run.status !== "completed") continue;
		const runId = runKey(run);
		for (const finding of run.findings) {
			const transition = latestByFinding.get(`${runId}:${finding.id}`);
			if (transition?.to !== "dismissed" || !transition.reason || transition.reason === "duplicate") continue;
			if (isOverturned(interaction, runId, finding.id, latestByFinding)) continue;
			items.push({ finding, reason: transition.reason, createdAt: transition.createdAt });
		}
	}
	return items;
};

const addToCluster = (clusters: Cluster[], item: DismissedItem) => {
	const title = normalizeTitle(item.finding.title);
	const tokens = patternTokens(item.finding);
	const match = clusters.find(
		(cluster) => cluster.reason === item.reason && (cluster.normalizedTitle === title || tokenSimilarity(cluster.tokens, tokens) >= 0.45),
	);
	if (match) {
		match.items.push(item);
		return;
	}
	clusters.push({ reason: item.reason, normalizedTitle: title, tokens, items: [item] });
};

const commonScope = (files: string[]): string => {
	if (files.length === 1) return files[0] ?? "**";
	const split = files.map((file) => file.split("/").slice(0, -1));
	const first = split[0] ?? [];
	const shared: string[] = [];
	for (let index = 0; index < first.length; index += 1) {
		const part = first[index];
		if (part && split.every((parts) => parts[index] === part)) shared.push(part);
		else break;
	}
	return shared.length ? `${shared.join("/")}/**` : "**";
};

const representativeTopic = (items: DismissedItem[]): string => {
	const counts = new Map<string, number>();
	for (const item of items) {
		const clean = item.finding.title.replace(/\s+/g, " ").trim().replace(/\.+$/, "");
		counts.set(clean, (counts.get(clean) ?? 0) + 1);
	}
	return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length || a[0].localeCompare(b[0]))[0]?.[0] ?? "Repeated pattern";
};

const buildSuggestion = (cluster: Cluster): LearnedRuleSuggestion => {
	const files = [...new Set(cluster.items.map((item) => item.finding.file))].sort().slice(0, 20);
	const scope = commonScope(files);
	const topic = representativeTopic(cluster.items);
	const where = scope === "**" ? "across the repository" : `in ${scope}`;
	const text = `Do not flag "${topic}" ${where} (${reasonPhrases[cluster.reason]}).`;
	const lastDismissedAt =
		cluster.items
			.map((item) => item.createdAt)
			.sort()
			.at(-1) ?? new Date(0).toISOString();
	return {
		id: learnedRuleId(text),
		text,
		reason: cluster.reason,
		count: cluster.items.length,
		scope,
		files,
		lastDismissedAt,
	};
};

/** synthesizes approval-gated repository rule suggestions from repeated user dismissals. */
export const suggestLearnedRules = ({
	items,
	approved,
	dismissed,
}: {
	items: SessionHistoryEntry[];
	approved: ApprovedLearnedRule[];
	dismissed: Record<string, number>;
}): LearnedRuleSuggestion[] => {
	const clusters: Cluster[] = [];
	for (const entry of items) {
		for (const item of collectDismissalsFromSession(entry)) addToCluster(clusters, item);
	}
	const approvedIds = new Set(approved.map((rule) => rule.id));
	return clusters
		.filter((cluster) => cluster.items.length >= 2)
		.map(buildSuggestion)
		.filter((suggestion) => !approvedIds.has(suggestion.id) && (dismissed[suggestion.id] ?? 0) < suggestion.count)
		.sort((a, b) => b.count - a.count || b.lastDismissedAt.localeCompare(a.lastDismissedAt));
};
