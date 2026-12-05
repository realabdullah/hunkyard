import type { BenchmarkReport, Interaction, ReviewSession } from "@hunkyard/domain";

type Finding = ReviewSession["findings"][number];
type Transition = Interaction["transitions"][number];
type Contributor = { agent: string; target: ReviewSession["target"] };
type Group = {
	agent: string;
	provider: string;
	model: string;
	findings: number;
	accepted: number;
	fixed: number;
	falsePositive: number;
	otherDismissed: number;
	unjudged: number;
};

export const recommendPresets = (report: BenchmarkReport) => {
	if (report.synthetic)
		return {
			recommendation: null,
			reason: "Scripted results cannot support model recommendations.",
		};
	const candidates = report.rows.filter((row) => row.status === "completed" && !row.error && row.precision > 0 && row.recall > 0);
	const ranked = candidates
		.map((row) => ({
			model: row.model,
			profile: row.profile,
			verify: row.verify,
			precision: row.precision,
			recall: row.recall,
			f1: row.precision + row.recall ? (2 * row.precision * row.recall) / (row.precision + row.recall) : 0,
			reservedTokens: row.reservedTokens,
		}))
		.sort((a, b) => b.f1 - a.f1 || b.precision - a.precision || a.reservedTokens - b.reservedTokens || a.model.localeCompare(b.model));
	return {
		recommendation: ranked[0] ?? null,
		ranked,
		reason:
			"Candidate for human evaluation on seeded fixtures only. No settings changed. Reserved tokens are budget reservations, not measured latency or cost.",
	};
};

const disposition = (transition: Transition | undefined): "accepted" | "fixed" | "falsePositive" | "otherDismissed" | "unjudged" => {
	if (transition?.to === "accepted") return "accepted";
	if (transition?.to === "fixed") return "fixed";
	if (transition?.to !== "dismissed") return "unjudged";
	return transition.reason === "false-positive" ? "falsePositive" : "otherDismissed";
};

const groupFor = (groups: Map<string, Group>, { agent, target }: Contributor) => {
	const key = JSON.stringify([agent, target.provider, target.model]);
	const existing = groups.get(key);
	if (existing) return existing;
	const group = {
		agent,
		provider: target.provider,
		model: target.model,
		findings: 0,
		accepted: 0,
		fixed: 0,
		falsePositive: 0,
		otherDismissed: 0,
		unjudged: 0,
	};
	groups.set(key, group);
	return group;
};

const countFinding = (groups: Map<string, Group>, run: ReviewSession, finding: Finding, interaction: Interaction) => {
	const transition = interaction.transitions
		.filter((entry) => entry.actor === "user" && entry.runId === run.runId && entry.findingId === finding.id)
		.at(-1);
	const contributors: Contributor[] = finding.attributions ?? [{ agent: "correctness", target: run.target }];
	for (const contributor of contributors) {
		const group = groupFor(groups, contributor);
		group.findings++;
		group[disposition(transition)]++;
	}
};

export const effectivenessAnalytics = (items: { runs: ReviewSession[]; interaction: Interaction }[]) => {
	const groups = new Map<string, Group>();
	let runs = 0;
	for (const { runs: sessions, interaction } of items) {
		for (const run of sessions.filter((session) => session.status === "completed")) {
			runs++;
			for (const finding of run.findings) countFinding(groups, run, finding, interaction);
		}
	}
	return {
		runs,
		groups: [...groups.values()].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
		caveat:
			"Local explicit user dispositions per completed run; unjudged and non-quality dismissals are separate. Reruns count separately. Multi-agent findings credit each contributor. This is not measured defect recall or causal effectiveness.",
	};
};
