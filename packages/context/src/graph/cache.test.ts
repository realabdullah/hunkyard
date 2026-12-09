import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { openSymbolCache } from "./cache";

test("symbol cache persists parsed blobs across opens, diffs tree oids incrementally and refuses symlinks", async () => {
	const dir = await mkdtemp(join(tmpdir(), "hunkyard-graph-cache-"));
	try {
		const path = join(dir, ".hunkyard", "sqlite", "code-graph.db");
		const first = await openSymbolCache(path);
		expect(first).not.toBeNull();
		const symbols = { definitions: [{ name: "scale", startLine: 1, endLine: 3 }], references: [{ name: "x", line: 2 }], imports: [] };
		first?.put([{ oid: "a".repeat(40), symbols }]);
		expect(first?.recordTree("1".repeat(40), [{ path: "a.py", oid: "a".repeat(40) }])).toEqual({ reused: 0, changed: 1 });
		first?.close();

		const second = await openSymbolCache(path);
		expect(second?.get("a".repeat(40))).toEqual(symbols);
		expect(
			second?.recordTree("2".repeat(40), [
				{ path: "a.py", oid: "a".repeat(40) },
				{ path: "b.py", oid: "b".repeat(40) },
			]),
		).toEqual({ reused: 1, changed: 1 });
		second?.close();

		const link = join(dir, "link.db");
		await symlink(path, link);
		expect(await openSymbolCache(link)).toBeNull();
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});
