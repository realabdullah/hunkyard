import { createGitFixture } from "@hunkyard/testing";
import { expect, test } from "vitest";
import { patchPreview } from "./patch-preview";

test("patch preview retains context, separates distant hunks and preserves missing final newline", async () => {
	const f = await createGitFixture();
	try {
		const lines = Array.from({ length: 40 }, (_, index) => `line ${index + 1}`);
		const before = lines.join("\n");
		lines[4] = "first edit";
		lines[34] = "second edit";
		const preview = await patchPreview(f.root, "nested/file.ts", before, lines.join("\n"));
		expect(preview.match(/^@@ /gm)).toHaveLength(2);
		expect(preview).toContain("-line 5\n+first edit");
		expect(preview).toContain("-line 35\n+second edit");
		expect(preview).toContain(" line 4\n");
		expect(preview).not.toContain("line 20");
		const eof = await patchPreview(f.root, "file.ts", "same\nold", "same\nnew\n");
		expect(eof).toContain("-old\n\\ No newline at end of file\n+new\n");
		expect(await patchPreview(f.root, "file.ts", "", "new\n")).toContain("@@ -0,0 +1 @@");
		expect(await patchPreview(f.root, "file.ts", "old\n", "")).toContain("@@ -1 +0,0 @@");
		expect(await f.git("status", "--porcelain")).toBe("");
	} finally {
		await f.dispose();
	}
});
