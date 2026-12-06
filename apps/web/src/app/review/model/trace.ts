import type { AgentId, ContextManifest, Finding, ReviewSnapshot } from "@hunkyard/domain";

/** The parts of a session a trace reads. */
export type TraceSource = {
	plan?: { agents: { id: AgentId }[] } | undefined;
	orchestration?: { agents: { id: AgentId }[] } | undefined;
	context?: Pick<ContextManifest, "files" | "excludedFiles" | "entries" | "omissions" | "redactions"> | undefined;
	snapshot: Pick<ReviewSnapshot, "files" | "omissions">;
};

export type TraceStep = { agent: AgentId; flagged: boolean };
export type Unseen = { path: string; why: string; kind: "hidden" | "left-out" };
export type Trace = {
	steps: TraceStep[];
	reviewers: number;
	flaggedBy: number;
	verifier: "kept" | "unchecked" | "none";
	read: { path: string; what: string }[];
	/** Other changed files the reviewers also read, counted rather than listed. */
	otherChanged: number;
	unseen: Unseen[];
};

const reasonWords: Record<string, string> = {
	surrounding: "around the change",
	import: "imported",
	symbol: "symbol used",
	test: "related test",
	reference: "referenced",
	semantic: "similar code",
};

const reviewersOf = (session: TraceSource): AgentId[] => {
	const planned = session.plan?.agents.map((route) => route.id) ?? session.orchestration?.agents.map((agent) => agent.id) ?? [];
	return planned.filter((id) => id !== "verifier");
};

const hasVerifier = (session: TraceSource) =>
	Boolean(session.plan?.agents.some((route) => route.id === "verifier") ?? session.orchestration?.agents.some((agent) => agent.id === "verifier"));

const verifierWord = (session: TraceSource, finding: Finding): Trace["verifier"] => {
	if (!hasVerifier(session)) return "none";
	return finding.verified ? "kept" : "unchecked";
};

/** Everything the reviewers could not see, the same for every finding in the run. */
export const unseenOf = (session: TraceSource): Unseen[] => {
	const context = session.context;
	const hidden = (context?.redactions ?? []).map(
		(entry): Unseen => ({ path: entry.path, kind: "hidden", why: `${entry.count} value${entry.count === 1 ? "" : "s"} hidden from the model` }),
	);
	const leftOut = [...(session.snapshot.omissions ?? []), ...(context?.omissions ?? [])].map(
		(entry): Unseen => ({ path: entry.path, kind: "left-out", why: entry.reason }),
	);
	const excluded = (context?.excludedFiles ?? [])
		.filter((path) => !leftOut.some((entry) => entry.path === path))
		.map((path): Unseen => ({ path, kind: "left-out", why: "Excluded by the project’s rules" }));
	return [...hidden, ...leftOut, ...excluded];
};

const readOf = (session: TraceSource, finding: Finding) => {
	const sent = session.context?.files ?? session.snapshot.files;
	const extra = (session.context?.entries ?? []).map((entry) => ({
		path: entry.path,
		what: `${reasonWords[entry.reason] ?? entry.reason} · lines ${entry.startLine}–${entry.endLine}`,
	}));
	const own = sent.includes(finding.file) ? [{ path: finding.file, what: "the change" }] : [];
	return { read: [...own, ...extra], otherChanged: sent.filter((path) => path !== finding.file).length };
};

/** How a finding was reached: who flagged it, whether the verifier kept it, and what the reviewers read and missed. */
export const traceOf = (session: TraceSource, finding: Finding): Trace => {
	const reviewers = reviewersOf(session);
	const attributed = new Set(finding.attributions?.map((entry) => entry.agent) ?? reviewers.slice(0, 1));
	const steps = reviewers.map((agent) => ({ agent, flagged: attributed.has(agent) }));
	return {
		steps,
		reviewers: Math.max(1, reviewers.length),
		flaggedBy: Math.max(1, steps.filter((step) => step.flagged).length),
		verifier: verifierWord(session, finding),
		...readOf(session, finding),
		unseen: unseenOf(session),
	};
};
