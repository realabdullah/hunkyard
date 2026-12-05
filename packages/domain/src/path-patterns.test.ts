import { expect, test } from "vitest";
import { matchesPath } from "./path-patterns";

test("portable root-relative globs distinguish directories and support nested matches without regex injection", () => {
	expect(matchesPath("src/Page.tsx", "src/**/*.tsx")).toBe(true);
	expect(matchesPath("src/a/Page.tsx", "src/**/*.tsx")).toBe(true);
	expect(matchesPath("src/a/Page.tsx", "src/*.tsx")).toBe(false);
	expect(matchesPath("vendor/a.ts", "vendor/")).toBe(true);
	expect(matchesPath("a[1].ts", "a[1].ts")).toBe(true);
});
