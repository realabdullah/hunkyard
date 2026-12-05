import { createHash, randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { emptyInteraction, ModelTargetSchema } from "@hunkyard/domain";
import { captureStaged } from "@hunkyard/git";
import { createSqliteSessionStore } from "@hunkyard/storage";
import { benchmarkCases, benchmarkFinding, createGitFixture } from "@hunkyard/testing";
import { expect, test } from "vitest";
import { effectivenessAnalytics, recommendPresets } from "./analytics";
import { createReviewService } from "./review-service";

const target = ModelTargetSchema.parse({ repository: "fixture", cloudConsent: false });
const policy = {
	version: 1 as const,
	instructions: [],
	sources: [],
	exclusions: [],
	hash: createHash("sha256")
		.update(JSON.stringify({ version: 1, instructions: [], sources: [], exclusions: [] }))
		.digest("hex"),
};

test("effectiveness analytics separate unjudged, preference and false-positive outcomes; synthetic recommendations abstain", async () => {
	const fixture = await createGitFixture();
	try {
		await writeFile(join(fixture.root, "nullable.ts"), `${benchmarkCases[0]?.bug}\n`);
		await fixture.git("add", ".");
		const snapshot = await captureStaged(fixture.root);
		const service = createReviewService({
			root: fixture.root,
			store: createSqliteSessionStore(fixture.root),
			captureStaged: async () => snapshot,
			resolvePolicy: async () => policy,
			loadTarget: async () => target,
			agent: { review: async () => [benchmarkFinding(0)] },
		});
		const session = await service.start({});
		await service.execute(session.id);
		const run = await service.get(session.id);
		if (!run) throw new Error("Missing run");
		const interaction = emptyInteraction(run.id);
		expect(effectivenessAnalytics([{ runs: [run], interaction }]).groups[0]?.unjudged).toBe(1);
		const finding = run.findings[0];
		if (!finding) throw new Error("Missing finding");
		interaction.transitions.push({
			id: randomUUID(),
			runId: run.runId ?? run.id,
			snapshotId: snapshot.id,
			findingId: finding.id,
			from: "open",
			to: "dismissed",
			actor: "user",
			reason: "false-positive",
			note: "PRIVATE NOTE",
			createdAt: new Date().toISOString(),
		});
		const report = effectivenessAnalytics([{ runs: [run], interaction }]);
		expect(report.groups[0]?.falsePositive).toBe(1);
		expect(JSON.stringify(report)).not.toContain("PRIVATE NOTE");
		interaction.transitions.push({
			...interaction.transitions[0]!,
			id: randomUUID(),
			reason: "preference",
		});
		expect(effectivenessAnalytics([{ runs: [run], interaction }]).groups[0]).toMatchObject({
			falsePositive: 0,
			otherDismissed: 1,
		});
		const row = {
			model: "fixture",
			profile: "quick" as const,
			verify: false,
			status: "completed",
			truePositives: 1,
			falsePositives: 0,
			recall: 0.2,
			precision: 1,
			rawCandidates: 1,
			finalFindings: 1,
			reservedTokens: 100,
		};
		expect(recommendPresets({ synthetic: true, rows: [row] }).recommendation).toBeNull();
		expect(
			recommendPresets({
				synthetic: false,
				rows: [
					{ ...row, status: "failed" },
					{ ...row, model: "successful" },
				],
			}).recommendation?.model,
		).toBe("successful");
		await service.shutdown();
	} finally {
		await fixture.dispose();
	}
});
