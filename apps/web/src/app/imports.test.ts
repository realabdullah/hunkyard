import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const app = dirname(fileURLToPath(import.meta.url));
const system = resolve(app, "../system");
const sources = readdirSync(app, { recursive: true, encoding: "utf8" }).filter((path) => /\.(tsx?|css)$/.test(path));
const specifiers = (text: string) =>
	[...text.matchAll(/(?:from\s+|import\s+|@import\s+|composes:.*from\s+)["']([^"']+)["']/g)].map((match) => match[1] ?? "");

describe("the Atlas UI", () => {
	it("imports only itself, the design system and packages, never the old UI or its CSS", () => {
		const strays = sources.flatMap((path) => {
			const file = join(app, path);
			return specifiers(readFileSync(file, "utf8"))
				.filter((specifier) => specifier.startsWith("."))
				.map((specifier) => resolve(dirname(file), specifier))
				.filter((target) => !target.startsWith(app) && !target.startsWith(system))
				.map((target) => `${path} → ${relative(app, target)}`);
		});
		expect(strays).toEqual([]);
	});
});
