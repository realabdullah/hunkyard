import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createGitFixture } from "@hunkyard/testing";
import { expect, test } from "vitest";
import { ensureLocalExcludes } from "./local-excludes";

test("local exclusions preserve user rules, ignore generated data, retain tracked files and work from linked worktrees", async () => {
	const f = await createGitFixture();
	try {
		await mkdir(join(f.root, ".git/info"), { recursive: true });
		await writeFile(join(f.root, ".git/info/exclude"), "# user rule\nkeep-local\n");
		await mkdir(join(f.root, ".hunkyard"));
		await writeFile(join(f.root, ".hunkyard/history"), "private");
		await writeFile(join(f.root, "file.ts.hunkyard-id.bak"), "backup");
		await writeFile(join(f.root, "file.ts.hunkyard-id.tmp"), "temporary");
		await writeFile(join(f.root, "hunkyard.config.json"), "{}");
		await ensureLocalExcludes(f.root);
		const rules = await readFile(join(f.root, ".git/info/exclude"), "utf8");
		await ensureLocalExcludes(f.root);
		expect(await readFile(join(f.root, ".git/info/exclude"), "utf8")).toBe(rules);
		expect(rules).toContain("# user rule\nkeep-local");
		expect(await f.git("status", "--porcelain")).toBe("?? hunkyard.config.json\n");
		await f.git("add", "-f", ".hunkyard/history");
		await ensureLocalExcludes(f.root);
		expect(await f.git("ls-files", ".hunkyard/history")).toBe(".hunkyard/history\n");
		const worktree = join(f.root, "linked");
		await f.git("worktree", "add", "--detach", worktree, "HEAD");
		await ensureLocalExcludes(worktree);
		expect(await readFile(join(f.root, ".git/info/exclude"), "utf8")).toBe(rules);
	} finally {
		await f.dispose();
	}
});

test("local exclusions refuse a symlinked exclude file without writing its target", async () => {
	const f = await createGitFixture();
	try {
		await mkdir(join(f.root, ".git/info"), { recursive: true });
		const target = join(f.root, "user-file");
		await writeFile(target, "unchanged");
		await symlink(target, join(f.root, ".git/info/exclude"));
		await expect(ensureLocalExcludes(f.root)).rejects.toThrow();
		expect(await readFile(target, "utf8")).toBe("unchanged");
	} finally {
		await f.dispose();
	}
});
