import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { diagnosticsAdvisory, maxDiagnosticBytes, maxDiagnosticInputBytes, maxDiagnosticItems } from "@hunkyard/domain";
import { describe, expect, it } from "vitest";
import { ingestDiagnostics, parseDiagnosticsText, readParsedDiagnostics } from "./diagnostics";

describe("diagnostics ingestion and normalization", () => {
	it("auto-detects SARIF 2.1.0, tsc text, ESLint JSON, and Biome JSON and filters by exclusions and snapshot files", async () => {
		const temp = await mkdtemp(join(tmpdir(), "hunkyard-diag-"));
		const repo = join(temp, "repo");
		await mkdir(join(repo, "src"), { recursive: true });
		try {
			const sarifPath = join(temp, "semgrep.sarif");
			const eslintPath = join(repo, "eslint.json");
			const biomePath = join(repo, "biome.json");
			const secretKey = ["sk-", "secret".repeat(4)].join("");

			await writeFile(
				sarifPath,
				JSON.stringify({
					version: "2.1.0",
					runs: [
						{
							tool: { driver: { name: "semgrep" } },
							results: [
								{
									ruleId: "js.sql-injection",
									level: "error",
									message: { text: `Unsanitized query with token="${secretKey}"` },
									locations: [
										{ physicalLocation: { artifactLocation: { uri: `file://${repo}/src/db.ts` }, region: { startLine: 14, startColumn: 3 } } },
									],
								},
								{
									ruleId: "suppressed-rule",
									level: "error",
									suppressions: [{ kind: "inSource" }],
									message: { text: "Ignored suppression" },
									locations: [{ physicalLocation: { artifactLocation: { uri: "src/db.ts" }, region: { startLine: 1 } } }],
								},
								{
									ruleId: "outside-snapshot",
									level: "warning",
									message: { text: "Unchanged file diagnostic" },
									locations: [{ physicalLocation: { artifactLocation: { uri: "src/unchanged.ts" }, region: { startLine: 2 } } }],
								},
							],
						},
					],
				}),
			);

			await writeFile(
				eslintPath,
				JSON.stringify([
					{
						filePath: join(repo, "src", "api.ts"),
						messages: [
							{ ruleId: "no-unused-vars", severity: 1, message: "Unused parameter", line: 8, column: 12 },
							{ ruleId: null, severity: 2, message: "Parsing failure" },
						],
					},
					{
						filePath: join(repo, "vendor", "bundle.js"),
						messages: [{ ruleId: "no-eval", severity: 2, message: "Excluded vendor file", line: 1, column: 1 }],
					},
				]),
			);

			await writeFile(
				biomePath,
				JSON.stringify({
					summary: { errors: 1, warnings: 0 },
					diagnostics: [
						{
							severity: "error",
							message: "Avoid double equals.",
							category: "lint/suspicious/noDoubleEquals",
							location: { path: "./src/api.ts", start: { line: 12, column: 5 } },
						},
						{
							severity: "info",
							description: "Legacy Biome v1 span coordinate.",
							category: "lint/style/useConst",
							location: { path: { file: "src/db.ts" }, span: [13, 16], sourceCode: "const a = 1;\nlet b = 2;" },
						},
					],
				}),
			);

			const tscText = [
				"\u001b[96msrc/api.ts\u001b[0m:\u001b[93m4\u001b[0m:\u001b[93m10\u001b[0m - \u001b[91merror\u001b[0m TS2322: Type 'string' is not assignable to type 'number'.",
				"src/db.ts(22,7): error TS2345: Argument of type 'unknown' is not assignable.",
				"  Type 'unknown' is not assignable to type 'string'.",
				"../../../../etc/passwd(1,1): error TS1005: Outside repo must drop.",
			].join("\n");

			const bundle = await ingestDiagnostics({
				paths: [sarifPath, eslintPath, biomePath, "-"],
				repoRoot: repo,
				cwd: repo,
				exclusions: ["vendor/**"],
				snapshotFiles: ["src/api.ts", "src/db.ts", "vendor/bundle.js"],
				stdin: Readable.from([tscText]),
			});

			expect(bundle.sources.map((entry) => [entry.label, entry.format])).toEqual([
				["semgrep.sarif", "sarif"],
				["eslint.json", "eslint"],
				["biome.json", "biome"],
				["stdin", "tsc"],
			]);
			expect(bundle.items.every((item) => item.file === "src/api.ts" || item.file === "src/db.ts")).toBe(true);
			expect(bundle.items.some((item) => item.message.includes(secretKey))).toBe(false);
			expect(bundle.items.some((item) => item.message.includes("[REDACTED]"))).toBe(true);
			expect(bundle.items.some((item) => item.rule === "suppressed-rule")).toBe(false);
			expect(
				bundle.items.some(
					(item) => item.tool === "tsc" && item.line === 22 && item.message.includes("Type 'unknown' is not assignable to type 'string'."),
				),
			).toBe(true);
			expect(bundle.items.some((item) => item.tool === "biome" && item.line === 2 && item.column === 1)).toBe(true);
			expect(bundle.items.some((item) => item.tool === "eslint" && item.line === undefined && item.severity === "error")).toBe(true);
			expect(bundle.items[0]?.severity).toBe("error");
		} finally {
			await rm(temp, { recursive: true, force: true });
		}
	});

	it("enforces strict safePath, symlink rejection, 2 MB per-input limit, and format validation", async () => {
		const temp = await mkdtemp(join(tmpdir(), "hunkyard-diag-sec-"));
		try {
			const traversal = parseDiagnosticsText({
				repoRoot: temp,
				content: JSON.stringify([
					{ filePath: "../outside.ts", messages: [{ severity: 2, message: "traversal", line: 1 }] },
					{ filePath: "/etc/passwd", messages: [{ severity: 2, message: "abs outside", line: 1 }] },
					{ filePath: "file:///etc/passwd", messages: [{ severity: 2, message: "uri outside", line: 1 }] },
					{ filePath: "sub\\file.ts", messages: [{ severity: 2, message: "backslash", line: 1 }] },
				]),
			});
			expect(traversal.items).toEqual([]);

			const emptyTsc = parseDiagnosticsText({ repoRoot: temp, content: "Found 0 errors.\n" });
			expect(emptyTsc).toMatchObject({ format: "tsc", items: [] });

			const cleanEslint = parseDiagnosticsText({ repoRoot: temp, content: "[]" });
			expect(cleanEslint).toMatchObject({ format: "eslint", items: [] });

			expect(() => parseDiagnosticsText({ repoRoot: temp, content: "just random prose\nnot diagnostics\n" })).toThrow(/Unrecognized diagnostics/);
			expect(() => parseDiagnosticsText({ repoRoot: temp, content: '{"unknown":true}' })).toThrow(/Unrecognized JSON/);
			expect(() => parseDiagnosticsText({ repoRoot: temp, content: "{bad json" })).toThrow(/Invalid JSON/);

			const realFile = join(temp, "real.json");
			const linkFile = join(temp, "link.json");
			await writeFile(realFile, "[]");
			await symlink(realFile, linkFile);
			await expect(readParsedDiagnostics([linkFile], { repoRoot: temp })).rejects.toThrow(/Unsafe diagnostic file/);

			const oversized = join(temp, "huge.log");
			await writeFile(oversized, Buffer.alloc(maxDiagnosticInputBytes + 1, "a"));
			await expect(readParsedDiagnostics([oversized], { repoRoot: temp })).rejects.toThrow(/2 MB/);

			await expect(
				readParsedDiagnostics(["-"], {
					repoRoot: temp,
					stdin: Readable.from([Buffer.alloc(maxDiagnosticInputBytes + 10, "a")]),
				}),
			).rejects.toThrow(/2 MB/);

			await expect(readParsedDiagnostics(["-", "-"], { repoRoot: temp, stdin: Readable.from(["[]"]) })).rejects.toThrow(/read once/);
		} finally {
			await rm(temp, { recursive: true, force: true });
		}
	});

	it("caps merged bundles at 80 items and 8 KB UTF-8 bytes while prioritizing errors", async () => {
		const temp = await mkdtemp(join(tmpdir(), "hunkyard-diag-cap-"));
		try {
			const manyPath = join(temp, "many.json");
			const many = Array.from({ length: 95 }, (_, index) => ({
				filePath: "src/app.ts",
				messages: [{ ruleId: `r-${index}`, severity: index >= 85 ? 2 : 1, message: `Issue ${index}`, line: index + 1 }],
			}));
			await writeFile(manyPath, JSON.stringify(many));
			const bundle80 = await ingestDiagnostics({
				paths: [manyPath],
				repoRoot: temp,
				exclusions: [],
				snapshotFiles: ["src/app.ts"],
			});
			expect(bundle80.items).toHaveLength(maxDiagnosticItems);
			expect(bundle80.truncatedCount).toBe(15);
			expect(bundle80.items.slice(0, 10).every((item) => item.severity === "error")).toBe(true);
			expect(Buffer.byteLength(diagnosticsAdvisory(bundle80, []))).toBeLessThanOrEqual(maxDiagnosticBytes);

			const bigPath = join(temp, "big.json");
			const big = Array.from({ length: 30 }, (_, index) => ({
				filePath: "src/app.ts",
				messages: [{ ruleId: `big-${index}`, severity: 2, message: `${index}: ${"x".repeat(500)}`, line: index + 1 }],
			}));
			await writeFile(bigPath, JSON.stringify(big));
			const bundle8k = await ingestDiagnostics({
				paths: [bigPath],
				repoRoot: temp,
				exclusions: [],
				snapshotFiles: ["src/app.ts"],
			});
			expect(bundle8k.items.length).toBeLessThan(30);
			expect(bundle8k.truncatedCount).toBe(30 - bundle8k.items.length);
			expect(Buffer.byteLength(diagnosticsAdvisory(bundle8k, []))).toBeLessThanOrEqual(maxDiagnosticBytes);
		} finally {
			await rm(temp, { recursive: true, force: true });
		}
	});
});
