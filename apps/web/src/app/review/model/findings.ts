import type { DismissReason, Finding, FindingStatus, Interaction, ReviewSession } from "@hunkyard/domain";
import type { Stop } from "./route";

export type Tone = "high" | "medium" | "low";

export const toneOf: Record<Finding["severity"], Tone> = {
	critical: "high",
	high: "high",
	major: "high",
	medium: "medium",
	minor: "low",
	low: "low",
	info: "low",
};

export const severityWord: Record<Finding["severity"], string> = {
	critical: "critical",
	high: "high",
	major: "major",
	medium: "medium",
	minor: "minor",
	low: "low",
	info: "info",
};

export const dismissReasons: { id: DismissReason; label: string }[] = [
	{ id: "false-positive", label: "Wrong" },
	{ id: "preference", label: "Not our style" },
	{ id: "accepted-risk", label: "Accepted risk" },
	{ id: "duplicate", label: "Duplicate" },
	{ id: "out-of-scope", label: "Out of scope" },
];

const settled: Record<FindingStatus, boolean> = {
	open: false,
	investigating: false,
	reintroduced: false,
	accepted: true,
	fixed: true,
	dismissed: true,
	stale: true,
};

export const isSettled = (status: FindingStatus) => settled[status];

export const runIdOf = (session: Pick<ReviewSession, "id" | "runId">) => session.runId ?? session.id;

const latestTransition = (interaction: Interaction | null, runId: string, finding: Finding) =>
	[...(interaction?.transitions ?? [])].reverse().find((entry) => entry.runId === runId && entry.findingId === finding.id);

/** The finding's latest decision in this run, or the status it was stored with. */
export const statusOf = (interaction: Interaction | null, runId: string, finding: Finding): FindingStatus =>
	latestTransition(interaction, runId, finding)?.to ?? finding.status;

/** The dismiss reason behind the latest transition, when the finding was dismissed. */
export const dismissReasonOf = (interaction: Interaction | null, runId: string, finding: Finding) =>
	latestTransition(interaction, runId, finding)?.reason;

/** Findings in the order the route visits them: file by file, then top to bottom. */
export const findingsOnRoute = (route: Stop[], findings: Finding[]) => {
	const order = new Map(route.map((stop, index) => [stop.path, index]));
	return findings.filter((finding) => order.has(finding.file)).sort((a, b) => (order.get(a.file) ?? 0) - (order.get(b.file) ?? 0) || a.line - b.line);
};

/** The next finding after `fromId` still waiting for a decision, wrapping round to the start. */
export const nextUndecided = (ordered: Finding[], fromId: string | null, status: (finding: Finding) => FindingStatus) => {
	const start = ordered.findIndex((finding) => finding.id === fromId);
	const rotated = [...ordered.slice(start + 1), ...ordered.slice(0, start + 1)];
	return rotated.find((finding) => !isSettled(status(finding))) ?? null;
};

/** What is left: findings without a decision and files not yet marked read. */
export const remaining = (route: Stop[], findings: Finding[], status: (finding: Finding) => FindingStatus, read: Set<string>) => {
	const decisions = findings.filter((finding) => !isSettled(status(finding))).length;
	const files = route.filter((stop) => !read.has(stop.path)).length;
	return { decisions, files, total: decisions + files };
};

/** The transitions from one status to another: a settled finding is reopened before it takes a new decision. */
export const decisionSteps = (from: FindingStatus, to: FindingStatus): FindingStatus[] => {
	if (from === to) return [];
	return isSettled(from) && to !== "open" ? ["open", to] : [to];
};
