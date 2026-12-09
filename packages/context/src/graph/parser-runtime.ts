import { access, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Language, Parser, type Tree } from "web-tree-sitter";
import { coreGrammar } from "./languages";

const resolveModule = createRequire(import.meta.url);
const releaseDirectory = fileURLToPath(new URL("./grammars/", import.meta.url));

const exists = (path: string) =>
	access(path).then(
		() => true,
		() => false,
	);

const locate = async ({ pkg, file }: { pkg: string; file: string }) => {
	const bundled = join(releaseDirectory, basename(file));
	return (await exists(bundled)) ? bundled : resolveModule.resolve(`${pkg}/${file}`);
};

let ready: Promise<void> | undefined;
const parsers = new Map<string, Promise<Parser | null>>();

const startRuntime = async () => {
	const core = await locate(coreGrammar);
	await Parser.init({ locateFile: () => core });
};

const createParser = async (id: string, grammar: { pkg: string; file: string }) => {
	try {
		ready ??= startRuntime();
		await ready;
		const parser = new Parser();
		parser.setLanguage(await Language.load(await readFile(await locate(grammar))));
		return parser;
	} catch (error) {
		console.warn(
			`Code graph grammar for ${id} could not be loaded; falling back to text matching: ${error instanceof Error ? error.message : String(error)}`,
		);
		return null;
	}
};

export const parseSource = async (id: string, grammar: { pkg: string; file: string }, text: string): Promise<Tree | null> => {
	const pending = parsers.get(id) ?? createParser(id, grammar);
	parsers.set(id, pending);
	try {
		return (await pending)?.parse(text) ?? null;
	} catch {
		return null;
	}
};
