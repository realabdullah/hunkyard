import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { createGitFixture } from "../git-fixture";
import { isCached, verifyCase } from "./fetch";
import type { BugCase } from "./manifest";
import { evalTarget } from "./targets";

it("verifies a bug window only when it covers lines the pinned commit added", async () => {
	const fixture = await createGitFixture();
	try {
		await writeFile(
			join(fixture.root, "example.ts"),
			"export const value = 1;\nexport const twice = (n: number) => n * 3;\nexport const done = true;\n",
		);
		await fixture.git("commit", "-am", "feat: add helpers");
		const commit = (await fixture.git("rev-parse", "HEAD")).trim();
		const parent = (await fixture.git("rev-parse", "HEAD^")).trim();
		const item: BugCase = {
			id: "ts-fixture",
			kind: "bug",
			language: "typescript",
			repo: "https://github.com/example/repo",
			license: "MIT",
			commit,
			parent,
			fix: parent,
			changedLines: 2,
			source: "fix-cites-commit",
			bug: { file: "example.ts", startLine: 2, endLine: 2, description: "twice multiplies by three instead of two." },
		};
		await expect(verifyCase(fixture.root, item)).resolves.toBeUndefined();
		await expect(verifyCase(fixture.root, { ...item, bug: { ...item.bug, startLine: 1, endLine: 1 } })).rejects.toThrow(/no line the commit added/);
		await expect(verifyCase(fixture.root, { ...item, changedLines: 5 })).rejects.toThrow(/changes 2 lines/);
		await expect(verifyCase(fixture.root, { ...item, parent: commit })).rejects.toThrow(/parent is/);
		await expect(isCached("/nonexistent-eval-cache-path", item)).resolves.toBe(false);
	} finally {
		await fixture.dispose();
	}
});

it("refuses per-token hosted providers unless allowPaid is explicit and keeps local models on loopback", () => {
	expect(() => evalTarget({ provider: "deepseek" })).toThrow(/--allow-paid/);
	expect(() => evalTarget({ provider: "openai", model: "gpt-4.1-mini" })).toThrow(/--allow-paid/);
	expect(() => evalTarget({ provider: "ollama", endpoint: "https://example.com" })).toThrow(/loopback/);
	const sample: BugCase = {
		id: "ts-a",
		kind: "bug",
		language: "typescript",
		repo: "https://github.com/example/repo",
		license: "MIT",
		commit: "a".repeat(40),
		parent: "b".repeat(40),
		fix: "c".repeat(40),
		changedLines: 1,
		source: "fix-cites-commit",
		bug: { file: "a.ts", startLine: 1, endLine: 1, description: "sample bug description" },
	};
	const paid = evalTarget({ provider: "deepseek", allowPaid: true })(sample);
	expect(paid.privacy).toBe("cloud-allowed");
	expect(paid.cloudConsent).toBe(true);
	expect(paid.structuredOutput).toBe("json");
	expect(paid.approvedHostedOrigins).toEqual(["https://api.deepseek.com"]);
	const cli = evalTarget({ provider: "claude-code" })(sample);
	expect(cli.privacy).toBe("cloud-allowed");
});
