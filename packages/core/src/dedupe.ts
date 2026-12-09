import { type FindingDraft, findingKey, type Orchestration, type ReviewPlan, type ReviewSession, sameRootCause } from "@hunkyard/domain";

type Severity = FindingDraft["severity"];
type Route = ReviewPlan["agents"][number];
type Attribution = NonNullable<ReviewSession["findings"][number]["attributions"]>[number];
export type AttributedDraft = FindingDraft & { attributions: Attribution[]; verified?: boolean };

const severityRank: Record<Severity, number> = { critical: 6, high: 5, major: 5, medium: 4, low: 3, minor: 3, info: 2 };

const findCluster = (clusters: AttributedDraft[], finding: FindingDraft) => {
	const key = findingKey(finding);
	return clusters.find((existing) => findingKey(existing) === key || sameRootCause(existing, finding));
};

const addToClusters = (clusters: AttributedDraft[], finding: FindingDraft, route: Route) => {
	const attribution: Attribution = { agent: route.id, target: route.target, promptVersion: "specialists-v2" };
	const previous = findCluster(clusters, finding);
	if (!previous) {
		clusters.push({ ...finding, attributions: [attribution] });
		return;
	}
	if (severityRank[finding.severity] > severityRank[previous.severity]) previous.severity = finding.severity;
	if (!previous.attributions.some((entry) => entry.agent === route.id)) previous.attributions.push(attribution);
};

/** clusters specialist findings by exact key or same-location root cause, preserving all attributions deterministically. */
export const mergeFindings = (state: Orchestration, routes: Route[]): AttributedDraft[] => {
	const clusters: AttributedDraft[] = [];
	for (const route of routes) {
		const agent = state.agents.find((entry) => entry.id === route.id);
		for (const finding of agent?.findings ?? []) addToClusters(clusters, finding, route);
	}
	// Sorting makes the order independent of which agent finished first.
	return clusters.sort((a, b) => findingKey(a).localeCompare(findingKey(b)));
};
