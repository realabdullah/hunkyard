import { createHash, randomUUID } from "node:crypto";
import { emptyInteraction, type Finding, type Interaction, ModelTargetSchema, type ReviewSession, type ReviewSnapshot } from "@hunkyard/domain";
import { expect, test } from "vitest";
import { suggestLearnedRules } from "./learned-rules";

const makeSnapshot = (files: string[]): ReviewSnapshot => ({
	version: 2,
	id: randomUUID(),
	scope: "staged",
	repoRoot: "/fixture",
	repositoryGitDir: "/fixture/.git",
	headSha: "a".repeat(40),
	baseTree: "b".repeat(40),
	indexTree: "c".repeat(40),
	diff: "",
	diffHash: createHash("sha256").update(files.join(",")).digest("hex"),
	gitVersion: "git version fixture",
	files,
	changes: [],
	sources: [],
	createdAt: "2026-12-09T00:00:00.000Z",
});

const makeFinding = (snapshotId: string, runId: string, file: string, title: string): Finding => ({
	id: randomUUID(),
	file,
	line: 1,
	side: "new",
	severity: "low",
	title,
	explanation: `Explanation for ${title}`,
	evidence: "const x = 1;",
	recommendation: "Leave as is",
	status: "open",
	snapshotId,
	runId,
	model: "fixture",
	provider: "ollama",
	policyHash: "hash",
	promptVersion: "correctness-v2",
});

const makeRun = (id: string, files: string[], titles: string[]): { run: ReviewSession; runId: string; snapshot: ReviewSnapshot } => {
	const snapshot = makeSnapshot(files);
	const runId = randomUUID();
	const policyBase = { version: 1 as const, instructions: [], sources: [], exclusions: [] };
	const findings = files.map((file, index) => makeFinding(snapshot.id, runId, file, titles[index] ?? titles[0]!));
	return {
		runId,
		snapshot,
		run: {
			version: 2,
			id,
			revision: 1,
			runId,
			status: "completed",
			snapshot,
			policy: { ...policyBase, hash: createHash("sha256").update(JSON.stringify(policyBase)).digest("hex") },
			target: ModelTargetSchema.parse({ repository: "/fixture", cloudConsent: false }),
			findings,
			instructions: [],
			createdAt: "2026-12-09T00:00:00.000Z",
			completedAt: "2026-12-09T00:01:00.000Z",
		},
	};
};

const dismiss = (
	interaction: Interaction,
	run: ReviewSession,
	finding: Finding,
	reason: NonNullable<Interaction["transitions"][number]["reason"]>,
	at: string,
) => {
	interaction.transitions.push({
		id: randomUUID(),
		runId: run.runId!,
		snapshotId: run.snapshot.id,
		findingId: finding.id,
		from: "open",
		to: "dismissed",
		actor: "user",
		reason,
		note: "",
		createdAt: at,
	});
};

test("suggestLearnedRules clusters repeated dismissals by scope and reason, excludes duplicates/overturned/approved, and respects dismissed counts", () => {
	const s1Id = randomUUID();
	const r1 = makeRun(s1Id, ["packages/legacy/a.ts", "packages/legacy/b.ts"], ["Missing JSDoc", "Missing JSDoc"]);
	const r1Rerun = makeRun(s1Id, ["packages/legacy/a.ts", "packages/legacy/b.ts"], ["Missing JSDoc", "Missing JSDoc"]);
	const i1 = emptyInteraction(s1Id);
	dismiss(i1, r1.run, r1.run.findings[0]!, "preference", "2026-12-09T01:00:00.000Z");
	dismiss(i1, r1.run, r1.run.findings[1]!, "preference", "2026-12-09T01:05:00.000Z");
	// System carry-forward on rerun must not inflate the dismissal count.
	i1.transitions.push({
		id: randomUUID(),
		runId: r1Rerun.runId,
		snapshotId: r1Rerun.snapshot.id,
		findingId: r1Rerun.run.findings[0]!.id,
		from: "open",
		to: "dismissed",
		actor: "system",
		note: "Carried",
		createdAt: "2026-12-09T01:10:00.000Z",
	});

	// Duplicate dismissals and single-occurrence dismissals do not synthesize rules.
	const s2Id = randomUUID();
	const r2 = makeRun(s2Id, ["src/a.ts", "src/b.ts", "src/c.ts"], ["Dup issue", "Dup issue", "One-off bug"]);
	const i2 = emptyInteraction(s2Id);
	dismiss(i2, r2.run, r2.run.findings[0]!, "duplicate", "2026-12-09T02:00:00.000Z");
	dismiss(i2, r2.run, r2.run.findings[1]!, "duplicate", "2026-12-09T02:01:00.000Z");
	dismiss(i2, r2.run, r2.run.findings[2]!, "false-positive", "2026-12-09T02:02:00.000Z");

	// An overturned dismissal in a reconciled rerun is excluded.
	const s3Id = randomUUID();
	const r3a = makeRun(s3Id, ["src/auth.ts"], ["Checked guard"]);
	const r3b = makeRun(s3Id, ["src/auth.ts"], ["Checked guard"]);
	const i3 = emptyInteraction(s3Id);
	dismiss(i3, r3a.run, r3a.run.findings[0]!, "false-positive", "2026-12-09T03:00:00.000Z");
	i3.comparisons.push({
		runId: r3b.runId,
		previousRunId: r3a.runId,
		oldFindingId: r3a.run.findings[0]!.id,
		newFindingId: r3b.run.findings[0]!.id,
		outcome: "matched",
		note: "Matched",
	});
	i3.transitions.push({
		id: randomUUID(),
		runId: r3b.runId,
		snapshotId: r3b.snapshot.id,
		findingId: r3b.run.findings[0]!.id,
		from: "dismissed",
		to: "accepted",
		actor: "user",
		note: "",
		createdAt: "2026-12-09T03:05:00.000Z",
	});

	const items = [
		{ runs: [r1.run, r1Rerun.run], interaction: i1 },
		{ runs: [r2.run], interaction: i2 },
		{ runs: [r3a.run, r3b.run], interaction: i3 },
	];
	const suggestions = suggestLearnedRules({ items, approved: [], dismissed: {} });
	expect(suggestions).toHaveLength(1);
	expect(suggestions[0]).toMatchObject({
		reason: "preference",
		count: 2,
		scope: "packages/legacy/**",
		text: 'Do not flag "Missing JSDoc" in packages/legacy/** (treated as a style preference).',
	});

	const suggestion = suggestions[0]!;
	expect(suggestLearnedRules({ items, approved: [{ id: suggestion.id, text: suggestion.text }], dismissed: {} })).toEqual([]);
	expect(suggestLearnedRules({ items, approved: [], dismissed: { [suggestion.id]: 2 } })).toEqual([]);
	expect(suggestLearnedRules({ items, approved: [], dismissed: { [suggestion.id]: 1 } })).toHaveLength(1);
});
