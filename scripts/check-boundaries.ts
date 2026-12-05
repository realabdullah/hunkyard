import { readdir, readFile } from "node:fs/promises";
import { isBuiltin } from "node:module";
import { dirname, relative, resolve } from "node:path";
import { allowedDependencies, assertAcyclic, importedModules } from "./boundaries";
import { listFiles } from "./files";

type Manifest = { name: string; dependencies?: Record<string, string>; devDependencies?: Record<string, string> };

const root = process.cwd();
const workspaces: { group: string; path: string; manifest: Manifest }[] = [];
for (const group of ["apps", "packages"]) {
	for (const directory of await readdir(resolve(root, group))) {
		const path = resolve(root, group, directory);
		workspaces.push({ group, path, manifest: JSON.parse(await readFile(resolve(path, "package.json"), "utf8")) as Manifest });
	}
}
const workspaceNames = new Set(workspaces.map(({ manifest }) => manifest.name));

const platformFree = new Set(["@hunkyard/domain", "@hunkyard/core"]);
const packageOf = (specifier: string) =>
	specifier.startsWith("@") ? specifier.split("/").slice(0, 2).join("/") : (specifier.split("/")[0] ?? specifier);

const checkImport = (file: string, specifier: string, workspace: string, name: string, declared: string[]) => {
	const isTest = file.endsWith(".test.ts");
	if (specifier.startsWith(".")) {
		if (relative(workspace, resolve(dirname(file), specifier)).startsWith("..")) throw new Error(`${file}: cross-workspace relative import`);
		return;
	}
	if (isBuiltin(specifier)) {
		if (!isTest && platformFree.has(name)) throw new Error(`${file}: forbidden platform import ${specifier}`);
		return;
	}
	const packageName = packageOf(specifier);
	// VS Code provides this module only inside its extension host.
	if (packageName === "vscode" && name === "hunkyard-vscode") return;
	if (packageName === "vitest" && !isTest) throw new Error(`${file}: test runner in production code`);
	// Tests may build inputs with any workspace; those edges stay out of the dependency graph.
	if (declared.includes(packageName) || (isTest && (packageName === "vitest" || workspaceNames.has(packageName)))) return;
	throw new Error(`${file}: undeclared dependency ${specifier}`);
};

const graph = new Map<string, string[]>();
for (const { group, path, manifest } of workspaces) {
	const declared = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies });
	graph.set(manifest.name, declared);
	const allowed = group === "packages" ? allowedDependencies[manifest.name] : undefined;
	if (group === "packages" && !allowed) throw new Error(`Define boundary rules for ${manifest.name}`);
	for (const dependency of declared) {
		if (allowed && !allowed.includes(dependency)) throw new Error(`${manifest.name}: forbidden dependency ${dependency}`);
	}
	for (const file of (await listFiles(path)).filter((entry) => /\.[cm]?[jt]sx?$/.test(entry))) {
		for (const specifier of importedModules(await readFile(file, "utf8"), file)) checkImport(file, specifier, path, manifest.name, declared);
	}
}
assertAcyclic(graph);
console.log(`Package boundaries and dependency cycles checked (${graph.size} workspaces).`);
