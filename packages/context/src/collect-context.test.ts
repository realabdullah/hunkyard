import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ModelTargetSchema } from "@hunkyard/domain";
import { captureSnapshot, captureStaged, runBytes, treeEntries } from "@hunkyard/git";
import { createGitFixture, withUserConfig } from "@hunkyard/testing";
import { expect, test } from "vitest";
import { collectContext } from "./collect-context";
import { loadTarget } from "./config";
import { resolvePolicy } from "./policy";

const reader = async (root: string, tree: string) => ({
	entries: await treeEntries(root, tree),
	read: async (oid: string) => (await runBytes(root, ["cat-file", "blob", oid])).toString(),
});
const target = ModelTargetSchema.parse({ repository: "fixture", cloudConsent: false });

test("frozen surrounding/import/test/symbol context is bounded, redacted, hash-proven and excludes vendor source", async () =>
	withUserConfig(async ({ root, git }) => {
		await mkdir(join(root, "src"));
		await mkdir(join(root, "vendor"));
		await writeFile(join(root, "src/helper.ts"), 'export const helper = () => {\n\tconst password = "keep-private";\n\treturn 1;\n};\n');
		await writeFile(join(root, "src/example.test.ts"), 'import { calculate } from "./example";\nexpect(calculate()).toBe(1);\n');
		await writeFile(join(root, "src/references.ts"), 'import { calculate } from "./example";\ncalculate();\n');
		await writeFile(join(root, "vendor/hidden.ts"), 'const calculate = "excluded";\n');
		await writeFile(join(root, "src/example.ts"), "export const calculate = () => 1;\n");
		await git("add", ".");
		await git("commit", "-m", "test: navigation baseline");
		await writeFile(join(root, "src/example.ts"), 'import { helper } from "./helper";\nexport const calculate = () => helper() + 1;\n');
		await git("add", ".");
		const snapshot = await captureSnapshot(root);
		const policy = await resolvePolicy(root, snapshot.files);
		policy.exclusions.push("vendor/**");
		const target = await loadTarget(root);
		const context = await collectContext(snapshot, policy, target, await reader(root, snapshot.indexTree), 24000);
		expect(context.entries?.map((entry) => [entry.path, entry.reason])).toEqual(
			expect.arrayContaining([
				["src/example.ts", "surrounding"],
				["src/helper.ts", "import"],
				["src/example.test.ts", "test"],
				["src/references.ts", "reference"],
			]),
		);
		expect(context.entries?.some((entry) => entry.path.startsWith("vendor/"))).toBe(false);
		expect(context.entries?.find((entry) => entry.path === "src/helper.ts")?.text).toContain("[REDACTED]");
		for (const entry of context.entries ?? []) expect(entry.hash).toBe(createHash("sha256").update(entry.text).digest("hex"));
		await writeFile(join(root, "src/helper.ts"), "live replacement");
		expect(context.entries?.find((entry) => entry.path === "src/helper.ts")?.text).toContain("return 1");
		const tiny = await collectContext(
			snapshot,
			policy,
			{ ...target, contextWindow: 1024, maxTokens: 512 },
			await reader(root, snapshot.indexTree),
			1024,
		);
		expect(tiny.files).toEqual([]);
		expect(tiny.omissions?.some((entry) => entry.reason.includes("Reviewer input budget"))).toBe(true);
	}));

test("semantic retrieval uses frozen, excluded-filtered and redacted sources with bounded excerpts; disabled means zero requests", async () => {
	const fixture = await createGitFixture();
	const directory = await mkdtemp(join(tmpdir(), "hunkyard-semantic-"));
	const old = process.env.HUNKYARD_USER_CONFIG;
	process.env.HUNKYARD_USER_CONFIG = join(directory, "config.json");
	try {
		await writeFile(join(fixture.root, "related.ts"), 'export const rotate = () => "expiry";\n');
		await writeFile(join(fixture.root, "private.ts"), "export const privateValue = 1;\n");
		await fixture.git("add", ".");
		await fixture.git("commit", "-m", "test: semantic baseline");
		await writeFile(join(fixture.root, "example.ts"), "export const sessionLifetime = 30;\n");
		await fixture.git("add", "example.ts");
		const snapshot = await captureStaged(fixture.root);
		const effective = await resolvePolicy(fixture.root);
		effective.exclusions = ["private.ts"];
		const reader = {
			entries: await treeEntries(fixture.root, snapshot.indexTree),
			read: async (oid: string) => (await runBytes(fixture.root, ["cat-file", "blob", oid])).toString(),
		};
		let calls = 0;
		const semantic = {
			provenance: {
				version: 1 as const,
				provider: "ollama" as const,
				model: "fixture",
				endpoint: "http://127.0.0.1:11434",
			},
			embed: async (texts: string[]) => {
				calls++;
				expect(texts.join("\n")).not.toContain("privateValue");
				expect(texts.every((text) => Buffer.byteLength(text) <= 12000)).toBe(true);
				return texts.map(() => [1, 0]);
			},
		};
		await collectContext(snapshot, effective, target, reader);
		expect(calls).toBe(0);
		await writeFile(join(fixture.root, "related.ts"), "MUTATED WORKTREE");
		const context = await collectContext(snapshot, effective, target, reader, 24000, semantic);
		expect(calls).toBeGreaterThan(0);
		expect(context.entries?.find((entry) => entry.path === "related.ts")).toMatchObject({
			reason: "semantic",
			text: 'export const rotate = () => "expiry";\n',
		});
		expect(context.entries?.some((entry) => entry.path === "private.ts")).toBe(false);
		expect(context.semantic?.candidates).toBe(1);
	} finally {
		if (old === undefined) delete process.env.HUNKYARD_USER_CONFIG;
		else process.env.HUNKYARD_USER_CONFIG = old;
		await fixture.dispose();
		await rm(directory, { recursive: true, force: true });
	}
});

test("a Python change gets its enclosing function, its callers and its tests without any JS/TS source", async () =>
	withUserConfig(async ({ root, git }) => {
		await mkdir(join(root, "src"));
		await mkdir(join(root, "tests"));
		await writeFile(join(root, "src/util.py"), "def scale(x):\n    return x * 2\n\n\ndef other():\n    return 1\n");
		await writeFile(join(root, "src/app.py"), "from util import scale\n\n\ndef run(v):\n    return scale(v)\n\n\ndef unrelated():\n    return 0\n");
		await writeFile(join(root, "tests/test_util.py"), "from util import scale\n\n\ndef test_scale():\n    assert scale(2) == 4\n");
		await git("add", ".");
		await git("commit", "-m", "test: python baseline");
		await writeFile(join(root, "src/util.py"), "def scale(x):\n    return x * 3\n\n\ndef other():\n    return 1\n");
		await git("add", ".");
		const snapshot = await captureSnapshot(root);
		const policy = await resolvePolicy(root, snapshot.files);
		const context = await collectContext(snapshot, policy, await loadTarget(root), await reader(root, snapshot.indexTree), 24000);
		const entry = (path: string) => context.entries?.find((item) => item.path === path);
		expect(entry("src/util.py")).toMatchObject({ reason: "surrounding", startLine: 1, endLine: 2 });
		expect(entry("src/app.py")).toMatchObject({ reason: "reference" });
		expect(entry("src/app.py")?.text).toContain("def run(v):");
		expect(entry("src/app.py")?.text).not.toContain("unrelated");
		expect(entry("tests/test_util.py")?.reason).toBe("test");
	}));

test("sibling config/schema files and HCL blocks are included while docs do not starve code context", async () =>
	withUserConfig(async ({ root, git }) => {
		await mkdir(join(root, "mod"));
		await writeFile(join(root, "mod/README.md"), `${"# docs\n".repeat(400)}`);
		await writeFile(join(root, "mod/variables.tf"), 'variable "enable_vpc" {\n  type = bool\n  default = false\n}\n');
		await writeFile(join(root, "mod/main.tf"), 'resource "aws_vpc" "this" {\n  count = var.enable_vpc ? 1 : 0\n}\n');
		await git("add", ".");
		await git("commit", "-m", "test: hcl baseline");
		await writeFile(join(root, "mod/README.md"), `${"# updated docs\n".repeat(400)}`);
		await writeFile(join(root, "mod/main.tf"), 'resource "aws_vpc" "this" {\n  count = var.enable_vpc ? 2 : 0\n}\n');
		await git("add", ".");
		const snapshot = await captureSnapshot(root);
		const policy = await resolvePolicy(root, snapshot.files);
		const context = await collectContext(
			snapshot,
			policy,
			await loadTarget(root),
			{ ...(await reader(root, snapshot.indexTree)), treeOid: snapshot.indexTree, cachePath: join(root, ".hunkyard/sqlite/code-graph.db") },
			24000,
		);
		expect(context.entries?.some((item) => item.path === "mod/main.tf" && item.reason === "surrounding")).toBe(true);
		expect(context.entries?.some((item) => item.path === "mod/variables.tf")).toBe(true);
		expect(context.entries?.some((item) => item.path === "mod/README.md")).toBe(false);
	}));
