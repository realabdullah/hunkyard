import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import { isMissing } from "./config";

const cursorDirectoriesExist = async (root: string): Promise<boolean> => {
	// Check the source directory itself too, before entering it.
	for (const path of [".cursor", ".cursor/rules"]) {
		try {
			if ((await lstat(join(root, path))).isSymbolicLink()) throw new Error("Symlinked Cursor directory refused.");
		} catch (error) {
			if (isMissing(error)) return false;
			throw error;
		}
	}
	return true;
};
const sortedNames = async (path: string): Promise<string[]> => {
	try {
		return (await readdir(path)).sort();
	} catch (error) {
		if (isMissing(error)) return [];
		throw error;
	}
};
const isRuleFile = (name: string) => name.endsWith(".mdc") || name.endsWith(".md");
const collectRules = async (root: string, directory: string, found: string[]): Promise<void> => {
	for (const name of await sortedNames(join(root, directory))) {
		const path = `${directory}/${name}`;
		const stat = await lstat(join(root, path));
		if (stat.isSymbolicLink()) throw new Error("Symlinked Cursor rule source refused.");
		if (stat.isDirectory()) await collectRules(root, path, found);
		else if (isRuleFile(name)) found.push(path);
		if (found.length > 100) throw new Error("More than 100 Cursor rules. Disable this adapter or narrow the rules.");
	}
};
export const cursorFiles = async (root: string): Promise<string[]> => {
	if (!(await cursorDirectoriesExist(root))) return [];
	const found: string[] = [];
	await collectRules(root, ".cursor/rules", found);
	return found;
};
export const parseCursor = (content: string): { text: string; patterns: string[]; diagnostic?: string } => {
	const front = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
	if (!front)
		return {
			text: content,
			patterns: [],
			diagnostic: "No frontmatter: manually invoked rule omitted",
		};
	const metadata = front[1] ?? "";
	const always = /^alwaysApply:\s*true\s*$/m.test(metadata);
	const globs = metadata.match(/^globs:\s*(.*)$/m)?.[1]?.trim() ?? "";
	const patterns = globs
		.replace(/^\[|\]$/g, "")
		.split(",")
		.map((glob) => glob.trim().replace(/^["']|["']$/g, ""))
		.filter(Boolean);
	return {
		text: content.slice(front[0].length),
		patterns: always ? ["**"] : patterns,
		...(!always && !patterns.length ? { diagnostic: "Agent-requested/manual rule has no automatic applicability; omitted" } : {}),
	};
};
