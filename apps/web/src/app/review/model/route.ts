import type { ReviewSnapshot, SnapshotFileChange } from "@hunkyard/domain";
import { diffTotals } from "./diff-rows";

type Role = "code" | "test" | "config" | "docs" | "generated";

/** One changed file on the guided route, with the changed files it imports and those that import it. */
export type Stop = {
	path: string;
	status: SnapshotFileChange["status"];
	role: Role;
	added: number;
	removed: number;
	uses: string[];
	usedBy: string[];
};

const roleOrder: Role[] = ["code", "test", "config", "docs", "generated"];

const roleOf = (path: string): Role => {
	const name = path.split("/").pop() ?? path;
	if (
		/(^|\/)(dist|build|out|coverage)\//.test(path) ||
		/^(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|bun\.lockb?|Cargo\.lock|go\.sum)$/.test(name) ||
		/\.(min\.(js|css)|snap|map)$/.test(name)
	)
		return "generated";
	if (/\.(test|spec)\.[cm]?[jt]sx?$/.test(name) || /(^|\/)(__tests__|tests?|e2e)\//.test(path)) return "test";
	if (/\.(mdx?|txt|rst|adoc)$/i.test(name) || /^docs?\//.test(path) || /^LICENSE/i.test(name)) return "docs";
	if (name.startsWith(".") || path.startsWith(".github/") || /^(package\.json|tsconfig.*\.json|Dockerfile|Makefile)$/.test(name)) return "config";
	if (/\.config\.[cm]?[jt]s$/.test(name) || /\.(ya?ml|toml|ini|json|lock)$/.test(name)) return "config";
	return "code";
};

const importPattern = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*|@import\s+)['"]([^'"\n]+)['"]/g;
const extensions = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".vue", ".css", ".scss"];

const resolveImport = (from: string, specifier: string, known: Set<string>) => {
	if (!specifier.startsWith(".")) return null;
	const parts = from.split("/").slice(0, -1);
	for (const part of specifier.split("/")) {
		if (part === "..") parts.pop();
		else if (part !== ".") parts.push(part);
	}
	const base = parts.join("/");
	// TypeScript ESM imports name the emitted `.js` file, so the source extensions are tried too.
	const stem = base.replace(/\.[cm]?jsx?$/, "");
	const candidates = [base, stem].flatMap((candidate) => [
		candidate,
		...extensions.flatMap((extension) => [`${candidate}${extension}`, `${candidate}/index${extension}`]),
	]);
	return candidates.find((path) => known.has(path)) ?? null;
};

const pathOf = (change: SnapshotFileChange) => change.newPath ?? change.oldPath ?? "";

const importGraph = (snapshot: Pick<ReviewSnapshot, "sources">, changes: SnapshotFileChange[]) => {
	const textByOid = new Map(snapshot.sources.map((source) => [source.oid, source.text]));
	const known = new Set(changes.map(pathOf));
	const uses = new Map(changes.map((change) => [pathOf(change), new Set<string>()]));
	const usedBy = new Map(changes.map((change) => [pathOf(change), new Set<string>()]));
	for (const change of changes) {
		const path = pathOf(change);
		const text = change.newOid && !change.binary ? (textByOid.get(change.newOid) ?? "") : "";
		for (const match of text.matchAll(importPattern)) {
			const target = match[1] ? resolveImport(path, match[1], known) : null;
			if (!target || target === path) continue;
			uses.get(path)?.add(target);
			usedBy.get(target)?.add(path);
		}
	}
	return { uses, usedBy };
};

/** Within one role, each file comes after the files it imports; an import cycle keeps path order. */
const dependencyOrder = (group: Stop[]) => {
	const byPath = new Map(group.map((stop) => [stop.path, stop]));
	const ordered: Stop[] = [];
	const placed = new Set<string>();
	const visiting = new Set<string>();
	const visit = (stop: Stop) => {
		if (placed.has(stop.path) || visiting.has(stop.path)) return;
		visiting.add(stop.path);
		for (const dependency of stop.uses) {
			const next = byPath.get(dependency);
			if (next) visit(next);
		}
		visiting.delete(stop.path);
		placed.add(stop.path);
		ordered.push(stop);
	};
	for (const stop of group) visit(stop);
	return ordered;
};

/**
 * The guided route through a change: code first, each file before the changed files that use it,
 * so definitions are read before their callers; then tests, config, docs and generated files.
 */
export const guidedRoute = (snapshot: Pick<ReviewSnapshot, "changes" | "sources" | "diff">): Stop[] => {
	const changes = snapshot.changes.filter((change) => pathOf(change));
	const totals = diffTotals(snapshot);
	const { uses, usedBy } = importGraph(snapshot, changes);
	const stops = changes.map(
		(change): Stop => ({
			path: pathOf(change),
			status: change.status,
			role: roleOf(pathOf(change)),
			added: totals.get(pathOf(change))?.added ?? 0,
			removed: totals.get(pathOf(change))?.removed ?? 0,
			uses: [...(uses.get(pathOf(change)) ?? [])].sort(),
			usedBy: [...(usedBy.get(pathOf(change)) ?? [])].sort(),
		}),
	);
	return roleOrder.flatMap((role) => dependencyOrder(stops.filter((stop) => stop.role === role).sort((a, b) => a.path.localeCompare(b.path))));
};
