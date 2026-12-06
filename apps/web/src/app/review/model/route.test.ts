import type { SnapshotFileChange } from "@hunkyard/domain";
import { describe, expect, it } from "vitest";
import { diffRows, rowHolds } from "./diff-rows";
import { layoutMap } from "./map-layout";
import { guidedRoute } from "./route";

const oid = (n: number) => n.toString(16).padStart(40, "0");

const change = (path: string, n: number): SnapshotFileChange => ({
	status: "M",
	oldPath: path,
	newPath: path,
	oldMode: "100644",
	newMode: "100644",
	oldOid: oid(n + 100),
	newOid: oid(n),
	binary: false,
});

const files: Record<string, string> = {
	"src/routes.ts": "import { refresh } from './auth/session';\n",
	"src/auth/session.ts": "import { load } from '../db/token.js';\n",
	"src/db/token.ts": "export const load = () => 1;\n",
	"README.md": "# Demo\n",
	"src/auth/session.test.ts": "import { refresh } from './session';\n",
};

const paths = Object.keys(files);
const diff = paths.map((path) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,1 +1,1 @@\n-old\n+${files[path]}`).join("\n");
const snapshot = {
	diff,
	changes: paths.map((path, index) => change(path, index + 1)),
	sources: paths.map((path, index) => ({ oid: oid(index + 1), bytes: "", text: files[path] ?? null })),
};

describe("guidedRoute", () => {
	it("puts each file before the changed files that use it, then tests and docs", () => {
		expect(guidedRoute(snapshot).map((stop) => stop.path)).toEqual([
			"src/db/token.ts",
			"src/auth/session.ts",
			"src/routes.ts",
			"src/auth/session.test.ts",
			"README.md",
		]);
	});

	it("resolves ESM `.js` specifiers to their TypeScript source", () => {
		const session = guidedRoute(snapshot).find((stop) => stop.path === "src/auth/session.ts");
		expect(session).toMatchObject({ uses: ["src/db/token.ts"], usedBy: ["src/auth/session.test.ts", "src/routes.ts"] });
	});
});

describe("layoutMap", () => {
	it("flows linked files left to right by depth and lanes the rest below", () => {
		const layout = layoutMap(guidedRoute(snapshot), ["public/logo.png"], () => 100);
		const at = (path: string) => layout.nodes.find((node) => node.path === path);
		expect([at("src/db/token.ts")?.x, at("src/auth/session.ts")?.x, at("src/routes.ts")?.x]).toEqual([0, 364, 728]);
		expect(at("README.md")).toMatchObject({ lane: "standalone" });
		expect(at("public/logo.png")).toMatchObject({ lane: "outside" });
		expect(layout.lanes.map((entry) => entry.lane)).toEqual(["calls", "standalone", "outside"]);
		const standaloneTop = at("README.md")?.y ?? 0;
		expect(layout.nodes.filter((node) => node.lane === "calls").every((node) => node.y + node.h < standaloneTop)).toBe(true);
		expect(layout.edges).toHaveLength(3);
	});
});

describe("diffRows", () => {
	const twoHunks = {
		changes: [change("a.ts", 1)],
		diff: "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1,2 +1,2 @@ top\n keep\n-gone\n+came\n@@ -40,1 +40,2 @@\n same\n+added\n\\ No newline at end of file",
	};

	it("numbers each side across hunks and skips git's meta lines", () => {
		const rows = diffRows(twoHunks, "a.ts");
		expect(rows.map((row) => [row.kind, "oldNo" in row ? row.oldNo : null, "newNo" in row ? row.newNo : null])).toEqual([
			["gap", null, null],
			["ctx", 1, 1],
			["del", 2, null],
			["add", null, 2],
			["gap", null, null],
			["ctx", 40, 40],
			["add", null, 41],
		]);
		expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
	});

	it("anchors a finding on the side it cites", () => {
		const rows = diffRows(twoHunks, "a.ts");
		expect(rows.filter((row) => rowHolds(row, "old", 2)).map((row) => row.kind)).toEqual(["del"]);
		expect(rows.filter((row) => rowHolds(row, "new", 2)).map((row) => row.kind)).toEqual(["add"]);
	});
});
