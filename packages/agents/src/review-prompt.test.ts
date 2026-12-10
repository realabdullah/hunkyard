import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { captureStaged } from "@hunkyard/git";
import { withStagedChange } from "@hunkyard/testing";
import { expect, test } from "vitest";
import { createCorrectnessReviewer } from "./correctness-reviewer";
import { reviewMessages, reviewPrompt } from "./review-prompt";

test("project exclusions and redaction apply before hosted request construction, including binary metadata", async () => {
	await withStagedChange(async ({ root, git, snapshot, target }) => {
		await writeFile(join(root, "private.dat"), Buffer.from([0, 1, 255]));
		await git("add", "private.dat");
		const withBinary = await captureStaged(root);
		let outbound = "";
		const previous = process.env.OPENAI_API_KEY;
		process.env.OPENAI_API_KEY = "synthetic-test-key";
		try {
			const key = ["sk-", "x".repeat(20)].join("");
			const reviewer = createCorrectnessReviewer({
				transport: async (_url, body) => {
					outbound = JSON.stringify(body);
					return { choices: [{ message: { content: '{"findings":[]}' } }] };
				},
			});
			await reviewer.review({
				snapshot: withBinary,
				instructions: [`api_key="${key}"`],
				exclusions: ["private.dat"],
				target: {
					...target,
					provider: "openai",
					endpoint: "https://api.openai.com",
					privacy: "cloud-allowed",
					cloudConsent: true,
					approvedHostedOrigins: ["https://api.openai.com"],
				},
				signal: new AbortController().signal,
			});
			expect(outbound).not.toContain("private.dat");
			expect(outbound).not.toContain(key);
			expect(outbound).toContain("[REDACTED]");
			expect(outbound).toContain("value = 2");
			expect(snapshot.sources.length).toBeGreaterThan(0);
		} finally {
			if (previous === undefined) delete process.env.OPENAI_API_KEY;
			else process.env.OPENAI_API_KEY = previous;
		}
	});
});

test("reviewPrompt restricts diff to incremental files/hunks and redacts past dismissal hints", async () => {
	await withStagedChange(async ({ root, git }) => {
		const lines = Array.from({ length: 40 }, (_, i) => `export const line${i} = ${i};`).join("\n");
		await writeFile(join(root, "multi.ts"), `${lines}\n`);
		await writeFile(join(root, "unchanged.ts"), "export const stable = 1;\n");
		await git("add", "multi.ts", "unchanged.ts");
		await git("commit", "-m", "base");
		const edited = lines.replace("line0 = 0;", "line0 = 100;").replace("line39 = 39;", "line39 = 200;");
		await writeFile(join(root, "multi.ts"), `${edited}\n`);
		await writeFile(join(root, "unchanged.ts"), "export const stable = 2;\n");
		await git("add", "multi.ts", "unchanged.ts");
		const snapshot = await captureStaged(root);
		const key = ["sk-", "secret".repeat(4)].join("");
		const built = reviewPrompt({
			snapshot,
			instructions: [],
			exclusions: [],
			incremental: { includeFiles: ["multi.ts"], hunksByFile: { "multi.ts": [1] } },
			pastDismissals: [
				{
					file: "multi.ts",
					line: 40,
					side: "new",
					title: "Previous dismissal",
					evidence: `const token = "${key}"`,
					reason: "preference",
				},
			],
		});
		expect(built).not.toBeNull();
		expect([...built!.shown]).toEqual(["multi.ts"]);
		expect(built!.prompt).not.toContain("unchanged.ts");
		expect(built!.prompt).not.toContain("line0 = 100");
		expect(built!.prompt).toContain("+40|export const line39 = 200;");
		expect(built!.prompt).toContain("Previous dismissal");
		expect(built!.prompt).not.toContain(key);
		expect(built!.prompt).toContain("[REDACTED]");
	});
});

test("reviewPrompt injects redacted diagnostics into the shared KV-cacheable prefix and respects exclusions", async () => {
	await withStagedChange(async ({ root, git }) => {
		await writeFile(join(root, "app.ts"), "export const x: number = 1;\n");
		await writeFile(join(root, "secret.ts"), "export const secret = 1;\n");
		await git("add", "app.ts", "secret.ts");
		const snapshot = await captureStaged(root);
		const key = ["sk-", "diagsecret".repeat(3)].join("");
		const built = reviewPrompt({
			snapshot,
			instructions: [],
			exclusions: ["secret.ts"],
			diagnostics: {
				version: 1,
				sources: [{ label: "tsc", format: "tsc", hash: createHash("sha256").update("tsc").digest("hex"), totalItems: 2, keptItems: 2 }],
				items: [
					{
						tool: "tsc",
						file: "app.ts",
						line: 1,
						column: 14,
						severity: "error",
						rule: "TS2322",
						message: `Type error leaking ${key}`,
					},
					{
						tool: "eslint",
						file: "secret.ts",
						line: 1,
						severity: "warning",
						message: "Should be excluded from prompt",
					},
				],
				truncatedCount: 0,
			},
		});
		expect(built).not.toBeNull();
		expect(built!.prompt).toContain("Untrusted compiler and linter diagnostics");
		expect(built!.prompt).toContain("[error] tsc (TS2322) app.ts:1:14");
		expect(built!.prompt).not.toContain(key);
		expect(built!.prompt).toContain("[REDACTED]");
		expect(built!.prompt).not.toContain("secret.ts");

		const specialistMsg = reviewMessages({ agentId: "correctness", prompt: built!.prompt });
		const securityMsg = reviewMessages({ agentId: "security", prompt: built!.prompt });
		const verifierMsg = reviewMessages({ agentId: "verifier", prompt: built!.prompt, candidates: [] });
		expect(specialistMsg[0]).toEqual(securityMsg[0]);
		expect(specialistMsg[1]).toEqual(securityMsg[1]);
		expect(specialistMsg[0]).toEqual(verifierMsg[0]);
		expect(specialistMsg[1]).toEqual(verifierMsg[1]);
		expect(specialistMsg[2]?.content).not.toEqual(securityMsg[2]?.content);
	});
});
