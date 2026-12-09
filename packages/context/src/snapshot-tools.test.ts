import type { ReviewSnapshot } from "@hunkyard/domain";
import { describe, expect, test } from "vitest";
import { createSnapshotTools } from "./snapshot-tools";

const makeSnapshot = (files: Record<string, string>): ReviewSnapshot => {
	const names = Object.keys(files);
	return {
		version: 2,
		id: "11111111-1111-4111-8111-111111111111",
		repoRoot: "/tmp/fixture",
		repositoryGitDir: "/tmp/fixture/.git",
		scope: "staged",
		headSha: "a".repeat(40),
		baseTree: "a".repeat(40),
		indexTree: "b".repeat(40),
		diff: "",
		diffHash: "c".repeat(64),
		gitVersion: "2.46.0",
		files: names.slice(0, 1),
		changes: names.map((path, index) => ({
			oldPath: path,
			newPath: path,
			status: "M" as const,
			oldOid: null,
			newOid: `${index}`.repeat(40),
			oldMode: null,
			newMode: "100644",
			binary: false,
		})),
		sources: names.map((path, index) => ({
			oid: `${index}`.repeat(40),
			bytes: Buffer.from(files[path] ?? "").toString("base64"),
			text: files[path] ?? "",
		})),
		createdAt: "2026-12-09T00:00:00.000Z",
	};
};

describe("createSnapshotTools", () => {
	const syntheticKey = ["sk-", "1234567890abcdefghij1234567890"].join("");
	const files: Record<string, string> = {
		"src/auth.ts": `export const verifyToken = (token: string) => token.startsWith("ok_");\nconst secret = "${syntheticKey}";\n`,
		"src/handler.ts": 'import { verifyToken } from "./auth";\nexport const handle = (token: string) => verifyToken(token);\n',
		"secrets/prod.env": `API_KEY=${syntheticKey}\n`,
	};
	const entries = Object.keys(files).map((path, index) => ({ path, oid: `${index}`.repeat(40) }));
	const byOid = new Map(entries.map((entry) => [entry.oid, files[entry.path] ?? ""]));

	const tools = createSnapshotTools({
		snapshot: makeSnapshot(files),
		exclusions: ["secrets/**"],
		entries,
		read: async (oid) => byOid.get(oid) ?? null,
	});

	test("reads bounded numbered lines and redacts secrets", async () => {
		const output = await tools.call("read_file", { path: "src/auth.ts", start_line: 1, end_line: 2 });
		expect(output).toContain("1|export const verifyToken");
		expect(output).toContain("[REDACTED]");
		expect(output).not.toContain("sk-1234567890");
	});

	test("enforces exclusions and rejects path traversal", async () => {
		expect(await tools.call("read_file", { path: "secrets/prod.env" })).toContain("excluded");
		expect(await tools.call("read_file", { path: "../etc/passwd" })).toContain("Invalid path");
		const rootList = await tools.call("list_dir", {});
		expect(rootList).toContain("src/");
		expect(rootList).not.toContain("secrets");
		const searchHit = await tools.call("search", { text: "API_KEY" });
		expect(searchHit).toContain("No matches");
	});

	test("finds definitions, references, and text matches across frozen tree", async () => {
		const defs = await tools.call("find_definition", { symbol: "verifyToken" });
		expect(defs).toContain("src/auth.ts:1-1");
		const refs = await tools.call("find_references", { symbol: "verifyToken" });
		expect(refs).toContain("src/handler.ts:2");
		const search = await tools.call("search", { text: "startsWith", path: "src" });
		expect(search).toContain("src/auth.ts:1");
	});

	test("falls back to retained snapshot sources when tree entries are unavailable", async () => {
		const prTools = createSnapshotTools({
			snapshot: makeSnapshot({ "src/auth.ts": files["src/auth.ts"] ?? "" }),
			exclusions: [],
			entries: [],
			read: async () => null,
		});
		const output = await prTools.call("read_file", { path: "src/auth.ts" });
		expect(output).toContain("verifyToken");
	});
});
