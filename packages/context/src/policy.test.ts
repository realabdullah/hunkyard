import { createHash } from "node:crypto";
import { mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { withStagedChange, withUserConfig } from "@hunkyard/testing";
import { expect, test } from "vitest";
import { loadTarget, updateConfig } from "./config";
import { resolvePolicy } from "./policy";

test("rules are inspectable, exclusions are explicit, and repository config cannot grant cloud access", async () => {
	await withStagedChange(async ({ root }) => {
		await updateConfig(root, { rules: ["Global priority"], allowCloud: false });
		await mkdir(join(root, ".hunkyard"));
		await writeFile(join(root, ".hunkyard", "config.json"), JSON.stringify({ rules: ["Project advisory"], exclude: ["vendor/"] }));
		await writeFile(join(root, "AGENTS.md"), "Repository advisory");
		const policy = await resolvePolicy(root);
		expect(policy.instructions.map((line) => line.split(":")[0])).toEqual([
			"Repository advisory source AGENTS.md",
			"Project advisory rules",
			"User rule",
		]);
		expect(policy.exclusions).toEqual(["vendor/"]);
		expect(policy.sources[0]?.hash).toBe(createHash("sha256").update("Repository advisory").digest("hex"));
		await writeFile(join(root, ".hunkyard", "config.json"), JSON.stringify({ privacy: "cloud-allowed", cloudConsent: true }));
		await expect(resolvePolicy(root)).rejects.toThrow("only rules and exclude");
		expect((await loadTarget(root)).cloudConsent).toBe(false);
	});
});

test("nested adapters, Cursor globs, narrow Qodo TOML, explicit precedence and global policy are deterministic", async () =>
	withUserConfig(async ({ root }) => {
		await mkdir(join(root, "src"));
		await mkdir(join(root, ".cursor/rules"), { recursive: true });
		await mkdir(join(root, ".github"));
		await mkdir(join(root, ".hunkyard"));
		await writeFile(join(root, "AGENTS.md"), "Root rule");
		await writeFile(join(root, "src/AGENTS.md"), "Nested rule");
		await writeFile(join(root, "CLAUDE.md"), "Claude rule");
		await writeFile(join(root, ".github/copilot-instructions.md"), "Copilot rule");
		await writeFile(join(root, ".cursor/rules/frontend.mdc"), '---\nglobs: ["src/**/*.tsx"]\nalwaysApply: false\n---\nFrontend rule');
		await writeFile(join(root, ".cursor/rules/manual.mdc"), "---\ndescription: Manual only\nalwaysApply: false\n---\nManual rule");
		await writeFile(join(root, ".pr_agent.toml"), '[pr_reviewer]\nextra_instructions = "Qodo advisory"\n[config]\nmodel = "not-authority"\n');
		const paths = ["src/Page.tsx", "example.ts"];
		const first = await resolvePolicy(root, paths);
		expect(await resolvePolicy(root, paths)).toEqual(first);
		const refs = first.fileRules?.find((rule) => rule.path === "src/Page.tsx")?.sourcePaths ?? [];
		expect(refs).toContain("src/AGENTS.md");
		expect(refs).toContain(".cursor/rules/frontend.mdc");
		expect(first.fileRules?.find((rule) => rule.path === "example.ts")?.sourcePaths).not.toContain("src/AGENTS.md");
		expect(first.sources.find((source) => source.path === ".pr_agent.toml")?.content).toBe("Qodo advisory");
		expect(first.diagnostics?.join(" ")).toContain("manual");
		expect(first.conflicts?.[0]?.resolution).toContain("owner inspection");
		await writeFile(join(root, ".hunkyard/config.json"), JSON.stringify({ instructionOrder: ["src/AGENTS.md", "AGENTS.md"] }));
		const ordered = await resolvePolicy(root, paths);
		expect(ordered.fileRules?.find((rule) => rule.path === "src/Page.tsx")?.sourcePaths.slice(-2)).toEqual(["src/AGENTS.md", "AGENTS.md"]);
		expect(ordered.hash).not.toBe(first.hash);
		await writeFile(join(root, ".hunkyard/config.json"), JSON.stringify({ instructionSources: ["agents"] }));
		expect((await resolvePolicy(root, paths)).sources.map((source) => source.path)).toEqual(["AGENTS.md", "src/AGENTS.md"]);
	}));

test("instruction symlink escapes and oversized rules fail before policy can be used", async () =>
	withUserConfig(async ({ root }) => {
		await symlink("/etc/passwd", join(root, "AGENTS.md"));
		await expect(resolvePolicy(root)).rejects.toThrow("Unsafe");
		await rm(join(root, "AGENTS.md"));
		await writeFile(join(root, "AGENTS.md"), "x".repeat(1_000_001));
		await expect(resolvePolicy(root)).rejects.toThrow("oversized");
	}));
