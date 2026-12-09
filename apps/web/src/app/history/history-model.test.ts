import type { SessionSummary } from "@hunkyard/domain";
import { describe, expect, test } from "vitest";
import { filterHistory, formatStorageBytes } from "./history-model";

const sample = (overrides: Partial<SessionSummary> & { id: string }): SessionSummary => ({
	revision: 1,
	status: "completed",
	createdAt: "2026-12-09T10:00:00.000Z",
	findingCount: 2,
	target: {
		provider: "ollama",
		endpoint: "http://127.0.0.1:11434",
		model: "qwen2.5-coder:7b",
		privacy: "local-only",
		timeoutMs: 120_000,
		maxTokens: 4000,
		cloudConsent: false,
		repository: "repo-1",
	},
	snapshot: { files: ["src/auth.ts"], scope: "staged" },
	...overrides,
});

describe("filterHistory", () => {
	const sessions: SessionSummary[] = [
		sample({ id: "s1", status: "running", snapshot: { files: ["src/live.ts"], scope: "staged" } }),
		sample({ id: "s2", status: "completed", snapshot: { files: ["src/session.ts"], scope: "working-tree" } }),
		sample({ id: "s3", status: "failed", snapshot: { files: ["src/fail.ts"], scope: "unstaged" } }),
		sample({
			id: "s4",
			status: "completed",
			snapshot: { files: ["src/pr.ts"], scope: "staged", pullRequest: { number: 42, title: "Fix login" } },
		}),
	];

	test("filters by status and pull-request kind", () => {
		expect(filterHistory(sessions, "active", "").map((s) => s.id)).toEqual(["s1"]);
		expect(filterHistory(sessions, "completed", "").map((s) => s.id)).toEqual(["s2", "s4"]);
		expect(filterHistory(sessions, "failed", "").map((s) => s.id)).toEqual(["s3"]);
		expect(filterHistory(sessions, "pull-request", "").map((s) => s.id)).toEqual(["s4"]);
	});

	test("searches across title, PR number, files and model", () => {
		expect(filterHistory(sessions, "all", "#42").map((s) => s.id)).toEqual(["s4"]);
		expect(filterHistory(sessions, "all", "session.ts").map((s) => s.id)).toEqual(["s2"]);
		expect(filterHistory(sessions, "all", "qwen2.5").map((s) => s.id)).toHaveLength(4);
	});
});

test("formatStorageBytes formats B, KB and MB cleanly", () => {
	expect(formatStorageBytes(512)).toBe("512 B");
	expect(formatStorageBytes(12_288)).toBe("12 KB");
	expect(formatStorageBytes(2_621_440)).toBe("2.5 MB");
});
