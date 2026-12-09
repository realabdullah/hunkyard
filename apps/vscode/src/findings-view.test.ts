import { SessionSchema } from "@hunkyard/domain";
import { expect, test } from "vitest";
import { buildFindingsViewState, parseWebviewAction } from "./findings-model";
import { renderFindingsHtml } from "./findings-view";

const oid = (char: string) => char.repeat(40);

const sampleSession = (title: string) =>
	SessionSchema.parse({
		version: 2,
		id: "11111111-1111-4111-8111-111111111111",
		revision: 1,
		status: "completed",
		createdAt: "2026-12-09T00:00:00.000Z",
		updatedAt: "2026-12-09T00:00:01.000Z",
		instructions: [],
		policy: {
			version: 1,
			hash: "hash-1",
			rules: [],
			exclusions: [],
			instructions: [],
			sources: [],
			conflicts: [],
			contextBytes: 24000,
		},
		target: {
			repository: "/repo",
			provider: "ollama",
			endpoint: "http://127.0.0.1:11434",
			model: "qwen3-coder",
			privacy: "local-only",
			cloudConsent: false,
			structuredOutput: "schema",
			timeoutMs: 30000,
			maxTokens: 2048,
		},
		snapshot: {
			version: 2,
			id: "22222222-2222-4222-8222-222222222222",
			repoRoot: "/repo",
			repositoryGitDir: "/repo/.git",
			scope: "staged",
			headSha: oid("a"),
			baseTree: oid("b"),
			indexTree: oid("c"),
			diffHash: "d".repeat(64),
			gitVersion: "2.46.0",
			createdAt: "2026-12-09T00:00:00.000Z",
			files: ["src/clean.ts", "src/middleware/limit.ts"],
			changes: [
				{
					status: "M",
					oldPath: "src/clean.ts",
					newPath: "src/clean.ts",
					oldMode: "100644",
					newMode: "100644",
					oldOid: oid("1"),
					newOid: oid("2"),
					binary: false,
				},
				{
					status: "M",
					oldPath: "src/middleware/limit.ts",
					newPath: "src/middleware/limit.ts",
					oldMode: "100644",
					newMode: "100644",
					oldOid: oid("3"),
					newOid: oid("4"),
					binary: false,
				},
			],
			sources: [],
			diff: [
				"--- a/src/clean.ts",
				"+++ b/src/clean.ts",
				"@@ -1 +1 @@",
				"-const a = 1;",
				"+const a = 2;",
				"--- a/src/middleware/limit.ts",
				"+++ b/src/middleware/limit.ts",
				"@@ -41 +41,2 @@",
				" export const keyFor = () =>",
				"+  req.headers['x-forwarded-for'];",
			].join("\n"),
			omitted: [],
		},
		findings: [
			{
				id: "33333333-3333-4333-8333-333333333333",
				snapshotId: "22222222-2222-4222-8222-222222222222",
				file: "src/middleware/limit.ts",
				side: "new",
				line: 42,
				severity: "high",
				title,
				explanation: "Untrusted <script>alert(1)</script> header.",
				evidence: "req.headers['x-forwarded-for']",
				recommendation: "Use req.ip.",
				model: "qwen3-coder",
				provider: "ollama",
				policyHash: "hash-1",
				promptVersion: "specialists-v2",
				verified: true,
				status: "open",
			},
		],
	});

test("orders files with findings first and escapes untrusted text inside a strict-CSP webview", () => {
	const state = buildFindingsViewState(sampleSession("<img src=x onerror=alert(1)>"), false);
	expect(state.session?.files.map((file) => [file.order, file.path, file.added, file.removed])).toEqual([
		[1, "src/middleware/limit.ts", 1, 0],
		[2, "src/clean.ts", 1, 1],
	]);
	const html = renderFindingsHtml(state, { cspSource: "vscode-webview://test", nonce: "nonce123" });
	expect(html).toContain("default-src 'none'; style-src vscode-webview://test 'nonce-nonce123'");
	expect(html).not.toContain("<img src=x");
	expect(html).not.toContain("<script>alert(1)</script>");
	expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
	expect(html).toContain("Local-only · ollama");
});

test("validates webview actions and rejects unknown or empty messages", () => {
	expect(parseWebviewAction({ type: "review" })).toEqual({ type: "review" });
	expect(parseWebviewAction({ type: "openFinding", id: "f1" })).toEqual({ type: "openFinding", id: "f1" });
	expect(parseWebviewAction({ type: "openFinding", id: "   " })).toBeUndefined();
	expect(parseWebviewAction({ type: "execShell" })).toBeUndefined();
	expect(parseWebviewAction(null)).toBeUndefined();
});
