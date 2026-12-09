import { type FindingDraft, ModelTargetSchema, type Orchestration, type ReviewPlan } from "@hunkyard/domain";
import { expect, test } from "vitest";
import { calibrateConfidence } from "./confidence";
import { mergeFindings } from "./dedupe";

const target = ModelTargetSchema.parse({ repository: "fixture", cloudConsent: false });

const draft = (overrides: Partial<FindingDraft>): FindingDraft => ({
	file: "src/auth.ts",
	line: 10,
	side: "new",
	severity: "medium",
	title: "SQL injection in user lookup",
	explanation: "Unsanitized user id concatenated directly into SQL query string.",
	evidence: 'db.query("SELECT * FROM users WHERE id = " + id)',
	recommendation: "Use parameterized query.",
	confidence: "medium",
	...overrides,
});

test("root-cause dedupe clusters same-area overlapping defects across specialists and preserves unrelated ones", () => {
	const routes: ReviewPlan["agents"] = [
		{ id: "correctness", target },
		{ id: "security", target },
	];
	const state: Orchestration = {
		reservedTokens: 0,
		estimatedCostUsd: 0,
		reportedInputTokens: 0,
		reportedOutputTokens: 0,
		usageComplete: true,
		costComplete: true,
		agents: [
			{
				id: "correctness",
				status: "completed",
				attempts: 1,
				findings: [
					draft({ severity: "medium" }),
					draft({
						title: "Missing connection release",
						explanation: "Database handle leaks when promise rejects.",
						recommendation: "Close connection in finally.",
					}),
				],
			},
			{
				id: "security",
				status: "completed",
				attempts: 1,
				findings: [
					draft({
						line: 11,
						severity: "critical",
						title: "SQL injection via unsanitized user id",
						explanation: "Concatenated user id enables SQL query injection.",
					}),
				],
			},
		],
	};
	const merged = mergeFindings(state, routes);
	expect(merged).toHaveLength(2);
	const sqli = merged.find((finding) => finding.title.includes("SQL injection"));
	expect(sqli?.severity).toBe("critical");
	expect(sqli?.attributions.map((entry) => entry.agent)).toEqual(["correctness", "security"]);
});

test("calibrated confidence reflects verification, specialist agreement, tool use, and penalties", () => {
	const base = draft({ confidence: "medium" });
	const unverified = calibrateConfidence(base, { verified: false, agreeingAgents: 1, usedTools: false });
	const verifiedWithTools = calibrateConfidence(base, { verified: true, agreeingAgents: 2, usedTools: true });
	const weakNit = calibrateConfidence(
		draft({ confidence: "low", severity: "low", citationCorrection: { reportedLine: 9, method: "unique-exact-changed-line" } }),
		{ verified: false, agreeingAgents: 1, usedTools: false },
	);
	expect(verifiedWithTools.confidenceScore).toBeGreaterThan(unverified.confidenceScore);
	expect(verifiedWithTools.confidence).toBe("high");
	expect(weakNit.confidence).toBe("low");
	expect(weakNit.confidenceScore).toBeLessThan(0.3);
});
