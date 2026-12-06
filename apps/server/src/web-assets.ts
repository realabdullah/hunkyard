import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { Context } from "hono";
import { problem } from "./http";

const contentTypes = { ".js": "application/javascript", ".css": "text/css", ".ttf": "font/ttf" };

// `/next` serves the Atlas UI while Phase 9C builds it beside the current one.
const pages: Partial<Record<string, string>> = { "/": "index.html", "/next": "next.html" };

const readAsset = (requested: string) => {
	const bundled = new URL(`./web/${requested}`, import.meta.url);
	const source = new URL(`../../web/dist/${requested}`, import.meta.url);
	return readFile(fileURLToPath(bundled)).catch(() => readFile(fileURLToPath(source)));
};

export const serveWebAssets = async (c: Context) => {
	if (c.req.path.startsWith("/api/")) return problem(c, 404, "API route not found");
	const requested = pages[c.req.path] ?? c.req.path.slice(1);
	if (!/^(?:(?:index|next)\.html|assets\/[a-zA-Z0-9_.-]+)$/.test(requested)) return c.text("Not found", 404);
	const bytes = await readAsset(requested).catch(() => undefined);
	if (!bytes) return c.text("Web build missing. Run pnpm build before hunkyard open.", 503);
	const type = Object.entries(contentTypes).find(([extension]) => requested.endsWith(extension))?.[1] ?? "text/html";
	c.header("Content-Type", type);
	c.header(
		"Content-Security-Policy",
		"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; worker-src 'self'; font-src 'self' data:; connect-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'",
	);
	return c.body(bytes);
};
