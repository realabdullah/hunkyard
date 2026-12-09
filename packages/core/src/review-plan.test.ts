import { createHash } from "node:crypto";
import { ModelTargetSchema, type ReviewSession, type ReviewSnapshot, validateReviewProvenance } from "@hunkyard/domain";
import { expect, test } from "vitest";
import { createReviewPlan } from "./review-plan";

const target = (maxReviewTokens?: number) =>
	ModelTargetSchema.parse({
		repository: "fixture",
		cloudConsent: false,
		...(maxReviewTokens ? { maxReviewTokens } : {}),
	});

test("the configured total review budget is the run budget; crew profiles only supply defaults", () => {
	expect(createReviewPlan(target(2_500_000), { profile: "quick" }).maxTokens).toBe(2_500_000);
	expect(createReviewPlan(target(), { profile: "quick" }).maxTokens).toBe(40_000);
	expect(createReviewPlan(target(), { profile: "deep" }).maxTokens).toBe(240_000);
	expect(createReviewPlan(target(50_000), { tokenBudget: 90_000 }).maxTokens).toBe(50_000);
	expect(createReviewPlan(target(2_500_000), { tokenBudget: 90_000 }).maxTokens).toBe(90_000);
});

test("plans frozen under the old smaller-of-both budget still pass provenance", () => {
	const base = target(2_500_000);
	const plan = createReviewPlan(base, { profile: "quick" });
	const session = (maxTokens: number) =>
		({ target: base, plan: { ...plan, maxTokens }, findings: [], status: "failed" }) as Pick<
			ReviewSession,
			"target" | "plan" | "findings" | "status"
		> as ReviewSession;
	expect(() => validateReviewProvenance(session(2_500_000))).not.toThrow();
	expect(() => validateReviewProvenance(session(40_000))).not.toThrow();
	expect(() => validateReviewProvenance(session(123_456))).toThrow(/token budget mismatch/);
});

test("verifier is on by default in standard and deep profiles, off in quick, and overridable", () => {
	expect(createReviewPlan(target(), { profile: "quick" }).agents.map((route) => route.id)).toEqual(["correctness"]);
	expect(createReviewPlan(target(), { profile: "standard" }).agents.map((route) => route.id)).toEqual([
		"correctness",
		"security",
		"frontend",
		"verifier",
	]);
	expect(createReviewPlan(target(), { profile: "deep" }).agents.map((route) => route.id)).toEqual([
		"correctness",
		"security",
		"frontend",
		"architecture",
		"testing",
		"verifier",
	]);
	expect(createReviewPlan(target(), { profile: "standard", verify: false }).agents.map((route) => route.id)).toEqual([
		"correctness",
		"security",
		"frontend",
	]);
});

test("adaptive review plan selects matching specialists, scales tool budget, and enforces provenance", () => {
	const oid = "b".repeat(40);
	const diff =
		'diff --git a/infra/main.tf b/infra/main.tf\n--- a/infra/main.tf\n+++ b/infra/main.tf\n@@ -1,0 +1,1 @@\n+resource "aws_s3_bucket" "b" {}\n';
	const snapshot: ReviewSnapshot = {
		version: 2,
		id: "00000000-0000-4000-8000-000000000002",
		scope: "staged",
		repoRoot: "/repo",
		repositoryGitDir: "/repo/.git",
		headSha: oid,
		baseTree: oid,
		indexTree: oid,
		diff,
		diffHash: createHash("sha256").update(diff).digest("hex"),
		gitVersion: "2.46.0",
		files: ["infra/main.tf"],
		changes: [{ status: "A", oldPath: null, newPath: "infra/main.tf", oldMode: null, newMode: "100644", oldOid: null, newOid: oid, binary: false }],
		sources: [],
		createdAt: "2026-12-09T00:00:00.000Z",
	};
	const base = target();
	const plan = createReviewPlan(base, { profile: "standard" }, snapshot);
	expect(plan.agents.map((route) => route.id)).toEqual(["correctness", "security", "infrastructure", "verifier"]);
	expect(plan.maxToolCalls).toBe(6);
	const session = (override = {}) =>
		({ target: base, snapshot, plan: { ...plan, ...override }, findings: [], status: "failed" }) as Pick<
			ReviewSession,
			"target" | "snapshot" | "plan" | "findings" | "status"
		> as ReviewSession;
	expect(() => validateReviewProvenance(session())).not.toThrow();
	expect(() => validateReviewProvenance(session({ maxToolCalls: 2 }))).toThrow(/tool budget mismatch/);
});
