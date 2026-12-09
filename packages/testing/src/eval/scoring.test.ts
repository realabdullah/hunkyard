import { describe, expect, it } from "vitest";
import { selectCases } from "./benchmark";
import type { BugCase, EvalCase } from "./manifest";
import { compareEvalReports, type EvalReport } from "./report";
import { type CaseResult, type EvalFinding, isAtBug, locationHits, summarize } from "./scoring";

const sha = (digit: string) => digit.repeat(40);
const bug: BugCase = {
	id: "go-a",
	kind: "bug",
	language: "go",
	repo: "https://github.com/example/repo",
	license: "MIT",
	commit: sha("a"),
	parent: sha("b"),
	fix: sha("c"),
	changedLines: 40,
	source: "fix-cites-commit",
	bug: { file: "server/handler.go", startLine: 20, endLine: 24, description: "Nil map write panics when headers are absent." },
};
const clean: EvalCase = { ...bug, id: "go-clean", kind: "clean", note: "Docs-only refactor with no reported regression." };
const finding = (line: number, overrides: Partial<EvalFinding> = {}): EvalFinding => ({
	file: "server/handler.go",
	line,
	side: "new",
	title: "Nil map write",
	explanation: "headers may be nil",
	...overrides,
});
const result = (overrides: Partial<CaseResult>): CaseResult => ({
	caseId: "go-a",
	kind: "bug",
	language: "go",
	profile: "quick",
	status: "completed",
	findings: [],
	locationHits: [],
	verdicts: [],
	changedLines: 40,
	inputTokens: 900,
	outputTokens: 100,
	costUsd: 0,
	costComplete: false,
	wallMs: 2000,
	...overrides,
});

describe("eval location matching", () => {
	it("accepts new-side findings in the bug file within the window plus tolerance", () => {
		expect([16, 17, 20, 24, 27, 28].map((line) => isAtBug(finding(line), bug.bug))).toEqual([false, true, true, true, true, false]);
	});

	it("rejects findings on the old side or in another file", () => {
		expect(isAtBug(finding(21, { side: "old" }), bug.bug)).toBe(false);
		expect(isAtBug(finding(21, { file: "server/handler_test.go" }), bug.bug)).toBe(false);
	});

	it("never locates findings on clean cases", () => {
		expect(locationHits([finding(21)], clean)).toEqual([]);
		expect(locationHits([finding(5), finding(21), finding(23)], bug)).toEqual([1, 2]);
	});
});

describe("eval summary", () => {
	it("counts a located finding as recall only when the judge confirms it, if a judge ran", () => {
		const summary = summarize([
			result({ findings: [finding(21), finding(90)], locationHits: [0], verdicts: ["match"] }),
			result({ caseId: "go-b", findings: [finding(22)], locationHits: [0], verdicts: ["partial"] }),
			result({ caseId: "go-c", findings: [finding(80)] }),
		]);
		expect(summary.locationRecall).toBeCloseTo(2 / 3);
		expect(summary.judgedRecall).toBeCloseTo(1 / 3);
		expect(summary.precision).toBeCloseTo(1 / 4);
	});

	it("leaves judged recall unknown when a located case has no verdicts", () => {
		const summary = summarize([result({ findings: [finding(21)], locationHits: [0] })]);
		expect(summary.locationRecall).toBe(1);
		expect(summary.judgedRecall).toBeNull();
		expect(summary.precision).toBe(1);
	});

	it("measures noise on clean changes and excludes failed runs from rates", () => {
		const summary = summarize([
			result({ caseId: "c1", kind: "clean", findings: [finding(1), finding(2)] }),
			result({ caseId: "c2", kind: "clean" }),
			result({ caseId: "go-x", status: "failed", findings: [], error: "timeout" }),
		]);
		expect(summary.failed).toBe(1);
		expect(summary.bugCases).toBe(0);
		expect(summary.locationRecall).toBeNull();
		expect(summary.commentsPerCleanChange).toBe(1);
		expect(summary.tokensPer100Lines).toBe(2500);
	});
});

describe("eval case selection", () => {
	it("spreads a limited pilot across languages before repeating one", () => {
		const cases: EvalCase[] = [bug, { ...bug, id: "go-b" }, { ...bug, id: "py-a", language: "python" }, { ...bug, id: "rs-a", language: "rust" }];
		expect(selectCases(cases, { languages: [], kinds: [], ids: [], limit: 3 }).map((item) => item.id)).toEqual(["go-a", "py-a", "rs-a"]);
		expect(selectCases(cases, { languages: ["go"], kinds: ["bug"], ids: [], limit: 5 }).map((item) => item.id)).toEqual(["go-a", "go-b"]);
	});

	it("renders recall and precision deltas when comparing two saved eval reports", () => {
		const base: EvalReport = {
			version: 1,
			createdAt: "2026-12-09T00:00:00Z",
			provider: "deepseek",
			model: "deepseek-flash",
			judge: "deepseek deepseek-flash",
			manifestHash: "a".repeat(64),
			selection: "run",
			results: [result({ findings: [finding(80)] })],
		};
		const next: EvalReport = {
			...base,
			results: [result({ findings: [finding(21)], locationHits: [0], verdicts: ["match"] })],
		};
		const diff = compareEvalReports(base, next);
		expect(diff).toContain("0% → 100% (+100pp)");
		expect(diff).toContain("quick · go");
	});
});
