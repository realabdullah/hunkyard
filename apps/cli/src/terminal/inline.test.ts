import { emptyInteraction, type Interaction, SessionSchema } from "@hunkyard/domain";
import { describe, expect, it } from "vitest";
import { createAnsi, stripAnsi } from "./ansi";
import { renderInlineReview } from "./inline";

const diff = [
	"diff --git a/src/a.ts b/src/a.ts",
	"--- a/src/a.ts",
	"+++ b/src/a.ts",
	"@@ -1,3 +1,4 @@",
	" export const a = 1;",
	"+export const bad = a == 1;",
	" export const ok = true;",
	"diff --git a/src/b.ts b/src/b.ts",
	"--- a/src/b.ts",
	"+++ b/src/b.ts",
	"@@ -1,2 +1,3 @@",
	" export const b = 1;",
	"+export const secret = 'placeholder';",
].join("\n");

const baseSession = SessionSchema.parse({
	version: 2,
	id: "00000000-0000-4000-8000-000000000010",
	revision: 1,
	runId: "00000000-0000-4000-8000-000000000011",
	status: "completed",
	snapshot: {
		version: 2,
		id: "00000000-0000-4000-8000-000000000012",
		scope: "staged",
		repoRoot: "/tmp/repo",
		repositoryGitDir: "/tmp/repo/.git",
		headSha: "0123456789abcdef0123456789abcdef01234567",
		baseTree: "1111111111111111111111111111111111111111",
		indexTree: "2222222222222222222222222222222222222222",
		diffHash: "3333333333333333333333333333333333333333333333333333333333333333",
		gitVersion: "2.46.0",
		files: ["src/a.ts", "src/b.ts"],
		changes: [
			{
				status: "M",
				oldPath: "src/a.ts",
				newPath: "src/a.ts",
				oldMode: "100644",
				newMode: "100644",
				oldOid: "1111111111111111111111111111111111111111",
				newOid: "2222222222222222222222222222222222222222",
				binary: false,
			},
			{
				status: "M",
				oldPath: "src/b.ts",
				newPath: "src/b.ts",
				oldMode: "100644",
				newMode: "100644",
				oldOid: "1111111111111111111111111111111111111111",
				newOid: "2222222222222222222222222222222222222222",
				binary: false,
			},
		],
		sources: [],
		diff,
		createdAt: "2026-12-10T00:00:00.000Z",
	},
	policy: { version: 1, hash: "abc", instructions: [], sources: [], exclusions: [] },
	target: {
		provider: "ollama",
		model: "qwen2.5-coder:14b",
		endpoint: "http://127.0.0.1:11434",
		repository: "/tmp/repo",
		privacy: "local-only",
		cloudConsent: false,
	},
	plan: {
		options: { profile: "standard" },
		baseTarget: {
			provider: "ollama",
			model: "qwen2.5-coder:14b",
			endpoint: "http://127.0.0.1:11434",
			repository: "/tmp/repo",
			privacy: "local-only",
			cloudConsent: false,
		},
		agents: [
			{
				id: "correctness",
				target: {
					provider: "ollama",
					model: "qwen2.5-coder:14b",
					endpoint: "http://127.0.0.1:11434",
					repository: "/tmp/repo",
					privacy: "local-only",
					cloudConsent: false,
				},
			},
			{
				id: "verifier",
				target: {
					provider: "ollama",
					model: "qwen2.5-coder:14b",
					endpoint: "http://127.0.0.1:11434",
					repository: "/tmp/repo",
					privacy: "local-only",
					cloudConsent: false,
				},
			},
		],
		maxTokens: 120_000,
	},
	findings: [
		{
			id: "00000000-0000-4000-8000-000000000101",
			status: "open",
			snapshotId: "00000000-0000-4000-8000-000000000012",
			model: "qwen2.5-coder:14b",
			provider: "ollama",
			policyHash: "abc",
			promptVersion: "specialists-v2",
			file: "src/b.ts",
			line: 2,
			side: "new",
			severity: "critical",
			verified: false,
			title: "Hardcoded placeholder",
			explanation: "Avoid inline secret placeholders.",
			evidence: "export const secret = 'placeholder';",
			recommendation: "Read from environment.",
		},
		{
			id: "00000000-0000-4000-8000-000000000102",
			status: "open",
			snapshotId: "00000000-0000-4000-8000-000000000012",
			model: "qwen2.5-coder:14b",
			provider: "ollama",
			policyHash: "abc",
			promptVersion: "specialists-v2",
			file: "src/a.ts",
			line: 2,
			side: "new",
			severity: "high",
			verified: true,
			attributions: [
				{
					agent: "correctness",
					target: {
						provider: "ollama",
						model: "qwen2.5-coder:14b",
						endpoint: "http://127.0.0.1:11434",
						repository: "/tmp/repo",
						privacy: "local-only",
						cloudConsent: false,
					},
					promptVersion: "specialists-v2",
				},
			],
			title: "Loose equality",
			explanation: "Uses == instead of ===.",
			evidence: "export const bad = a == 1;",
			recommendation: "Use strict equality ===.",
		},
	],
	instructions: [],
	createdAt: "2026-12-10T00:00:00.000Z",
});

describe("inline terminal renderer", () => {
	it("groups findings in snapshot file order with severity badges, verifier status, diff excerpts, and recommendations", () => {
		const interaction: Interaction = {
			...emptyInteraction(baseSession.id),
			transitions: [
				{
					id: "00000000-0000-4000-8000-000000000201",
					runId: baseSession.runId!,
					snapshotId: baseSession.snapshot.id,
					findingId: baseSession.findings[0]!.id,
					from: "open",
					to: "dismissed",
					actor: "user",
					reason: "preference",
					note: "",
					createdAt: "2026-12-10T00:01:00.000Z",
				},
			],
		};

		const plain = renderInlineReview({ session: baseSession, interaction, ansi: createAnsi(false) });
		expect(plain).toContain("Hunkyard completed · 2 findings · staged · ollama/qwen2.5-coder:14b");
		expect(plain).toContain("src/a.ts (1 finding)");
		expect(plain).toContain("src/b.ts (1 finding)");
		expect(plain.indexOf("src/a.ts")).toBeLessThan(plain.indexOf("src/b.ts"));
		expect(plain).toContain("[HIGH] line 2 [verified] (correctness)");
		expect(plain).toContain("> 2 + export const bad = a == 1;");
		expect(plain).toContain("Fix: Use strict equality ===.");
		expect(plain).toContain("[CRITICAL] line 2 [unverified] [dismissed: Not our style]");

		const colored = renderInlineReview({ session: baseSession, ansi: createAnsi(true) });
		expect(colored).toContain("\x1b[");
		expect(stripAnsi(colored)).not.toContain("[dismissed");
	});

	it("renders a clean empty state when no findings exist", () => {
		const empty = { ...baseSession, findings: [] };
		const output = renderInlineReview({ session: empty, ansi: createAnsi(false) });
		expect(output).toContain("0 findings");
		expect(output).toContain("No findings.");
		expect(output).not.toContain("hunkyard triage");
	});
});
