import { createHash, randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { loadTarget, resolvePolicy } from "@hunkyard/context";
import { ReviewOptionsSchema, type ReviewSession } from "@hunkyard/domain";
import { captureStaged } from "@hunkyard/git";
import { withUserConfig } from "@hunkyard/testing";
import { expect, test } from "vitest";
import { planIncrementalReview } from "./incremental";
import { createReviewPlan } from "./review-plan";

const lines = Array.from({ length: 40 }, (_, index) => `export const line${index + 1} = ${index + 1};`).join("\n");

test("planIncrementalReview remaps shifted unchanged hunks and refuses carry-forward when routes or verifier escalate", async () => {
	await withUserConfig(async ({ root, git }) => {
		await writeFile(join(root, "file.ts"), `${lines}\n`);
		await git("add", "file.ts");
		await git("commit", "-m", "base");

		const firstText = lines.replace("line1 = 1;", "line1 = firstEdit();").replace("line40 = 40;", "line40 = bugBottom();");
		await writeFile(join(root, "file.ts"), `${firstText}\n`);
		await git("add", "file.ts");
		const snap1 = await captureStaged(root);
		const policy = await resolvePolicy(root, snap1.files);
		const target = await loadTarget(root);
		const plan = createReviewPlan(target, ReviewOptionsSchema.parse({ profile: "standard", verify: true }), snap1);
		const run1Id = randomUUID();
		const session1: ReviewSession = {
			version: 2,
			id: randomUUID(),
			revision: 1,
			runId: run1Id,
			status: "completed",
			snapshot: snap1,
			policy,
			target,
			plan,
			findings: [
				{
					id: randomUUID(),
					file: "file.ts",
					line: 40,
					side: "new",
					severity: "high",
					title: "Bottom bug",
					explanation: "bugBottom fails",
					evidence: "export const line40 = bugBottom();",
					recommendation: "Fix bugBottom",
					status: "open",
					snapshotId: snap1.id,
					runId: run1Id,
					model: target.model,
					provider: target.provider,
					policyHash: policy.hash,
					promptVersion: "specialists-v2",
					attributions: [{ agent: "correctness", target: plan.agents[0]!.target, promptVersion: "specialists-v2" }],
					verified: true,
				},
			],
			instructions: policy.instructions,
			createdAt: "2026-12-09T00:00:00.000Z",
			completedAt: "2026-12-09T00:01:00.000Z",
		};

		const secondText = lines
			.replace("line1 = 1;", "line1 = firstEdit();\nexport const addedLine = 0;")
			.replace("line40 = 40;", "line40 = bugBottom();");
		await writeFile(join(root, "file.ts"), `${secondText}\n`);
		await git("add", "file.ts");
		const snap2 = await captureStaged(root);
		const session2: ReviewSession = {
			...session1,
			revision: 2,
			runId: randomUUID(),
			status: "queued",
			snapshot: snap2,
			plan: createReviewPlan(target, ReviewOptionsSchema.parse({ profile: "standard", verify: true }), snap2),
			findings: [],
		};

		const incremental = planIncrementalReview([session1], session2);
		expect(incremental).not.toBeNull();
		expect(incremental?.includeFiles).toEqual(["file.ts"]);
		expect(incremental?.hunksByFile["file.ts"]).toEqual([0]);
		expect(incremental?.carried).toHaveLength(1);
		expect(incremental?.carried[0]?.line).toBe(41);

		const escalated: ReviewSession = {
			...session2,
			plan: createReviewPlan(target, ReviewOptionsSchema.parse({ profile: "standard", verify: true }), {
				...snap2,
				diff: Array.from({ length: 15 }, (_, index) => `+line ${index}`).join("\n"),
				diffHash: createHash("sha256").update("escalated").digest("hex"),
			}),
		};
		expect(planIncrementalReview([session1], escalated)).toBeNull();
	});
});
