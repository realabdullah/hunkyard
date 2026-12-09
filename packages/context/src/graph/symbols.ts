import type { Node } from "web-tree-sitter";
import { type LanguagePack, languageFor } from "./languages";
import { parseSource } from "./parser-runtime";

export type Definition = { name: string; startLine: number; endLine: number };
export type FileSymbols = { definitions: Definition[]; references: { name: string; line: number }[]; imports: string[] };

const tokenPattern = /[A-Za-z_][A-Za-z0-9_]{2,}/g;
const quotes = /^["'`]|["'`]$/g;
const lastSegment = (name: string) => name.split(/::|\./).pop() ?? name;

export const identifiersIn = (text: string) => new Set(text.match(tokenPattern));

const declaratorName = (node: Node) => {
	let current = node.childForFieldName("declarator");
	while (current?.childForFieldName("declarator")) current = current.childForFieldName("declarator");
	return current?.text;
};

const labelName = (node: Node) => {
	const labels = node.children.filter((child): child is Node => child?.type === "string_lit");
	return labels.at(-1)?.text.replace(quotes, "");
};

const firstIdentifier = (node: Node, identifiers: string[]) =>
	node.namedChildren.find((child) => child !== null && identifiers.includes(child.type))?.text;

const definitionName = (node: Node, pack: LanguagePack) => {
	if (pack.labelNames) return labelName(node);
	const name = node.childForFieldName("name")?.text ?? declaratorName(node) ?? firstIdentifier(node, pack.identifiers);
	return name === undefined ? undefined : lastSegment(name);
};

const record = (node: Node, pack: LanguagePack, symbols: FileSymbols) => {
	if (pack.imports.includes(node.type)) {
		symbols.imports.push(node.text.slice(0, 300));
		return false;
	}
	const required = Object.hasOwn(pack.definitions, node.type) ? pack.definitions[node.type] : undefined;
	const valueType = node.childForFieldName("value")?.type ?? "";
	if (required && (!required.length || required.includes(valueType))) {
		const name = definitionName(node, pack);
		if (name) symbols.definitions.push({ name, startLine: node.startPosition.row + 1, endLine: node.endPosition.row + 1 });
	}
	if (pack.identifiers.includes(node.type)) symbols.references.push({ name: node.text, line: node.startPosition.row + 1 });
	return true;
};

const collect = (root: Node, pack: LanguagePack): FileSymbols => {
	const symbols: FileSymbols = { definitions: [], references: [], imports: [] };
	const stack: Node[] = [root];
	for (let node = stack.pop(); node; node = stack.pop()) {
		if (!record(node, pack, symbols)) continue;
		for (const child of node.children) if (child) stack.push(child);
	}
	return symbols;
};

const textDefinitions = (lines: string[], pattern: RegExp | undefined) => {
	const starts = lines.flatMap((line, index) => {
		const name = pattern ? line.match(pattern)?.[1] : undefined;
		return name ? [{ name: lastSegment(name), startLine: index + 1 }] : [];
	});
	return starts.map((start, index) => ({ ...start, endLine: (starts[index + 1]?.startLine ?? lines.length + 1) - 1 }));
};

const textSymbols = (text: string, pack: LanguagePack): FileSymbols => {
	const lines = text.split("\n");
	const references = lines.flatMap((line, index) => (line.match(tokenPattern) ?? []).map((name) => ({ name, line: index + 1 })));
	return { definitions: textDefinitions(lines, pack.definitionPattern), references: references.slice(0, 20000), imports: [] };
};

export const extractSymbols = async (path: string, text: string): Promise<FileSymbols | null> => {
	const language = languageFor(path);
	if (!language) return null;
	const tree = language.pack.grammar ? await parseSource(language.id, language.pack.grammar, text) : null;
	if (!tree) return textSymbols(text, language.pack);
	try {
		return collect(tree.rootNode, language.pack);
	} finally {
		tree.delete();
	}
};
