import { ModelTargetSchema, type ReviewSession, validateReviewProvenance } from "@hunkyard/domain";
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
