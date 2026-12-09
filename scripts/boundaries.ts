import ts from "typescript";

const declaredModule = (node: ts.Node): string | undefined => {
	if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier))
		return node.moduleSpecifier.text;
	if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal))
		return node.argument.literal.text;
	return undefined;
};
const isModuleCall = (node: ts.Node): node is ts.CallExpression =>
	ts.isCallExpression(node) &&
	(node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === "require"));
export const importedModules = (text: string, filename: string): string[] => {
	const source = ts.createSourceFile(filename, text, ts.ScriptTarget.Latest, true);
	const imports: string[] = [];
	const visit = (node: ts.Node) => {
		const declared = declaredModule(node);
		if (declared !== undefined) imports.push(declared);
		if (isModuleCall(node)) {
			const argument = node.arguments[0];
			if (!argument || !ts.isStringLiteral(argument)) throw new Error(`${filename}: nonliteral module import is forbidden`);
			imports.push(argument.text);
		}
		ts.forEachChild(node, visit);
	};
	visit(source);
	return imports;
};

export const allowedDependencies: Record<string, readonly string[]> = {
	"@hunkyard/domain": ["zod"],
	"@hunkyard/core": ["@hunkyard/domain"],
	"@hunkyard/providers": ["@hunkyard/domain", "zod"],
	"@hunkyard/git": ["@hunkyard/domain"],
	"@hunkyard/context": ["@hunkyard/domain", "web-tree-sitter", "tree-sitter-wasms", "@tree-sitter-grammars/tree-sitter-hcl"],
	"@hunkyard/storage": ["@hunkyard/domain"],
	"@hunkyard/agents": ["@hunkyard/domain"],
	"@hunkyard/testing": [
		"hunkyard-vscode",
		"@hunkyard/providers",
		"@hunkyard/context",
		"@hunkyard/agents",
		"@hunkyard/server",
		"@hunkyard/domain",
		"@hunkyard/core",
		"@hunkyard/git",
		"@hunkyard/storage",
		"zod",
	],
};

export const assertAcyclic = (graph: Map<string, string[]>) => {
	const done = new Set<string>();
	const visit = (name: string, path: string[]) => {
		if (path.includes(name)) throw new Error(`Dependency cycle: ${[...path, name].join(" -> ")}`);
		if (done.has(name)) return;
		for (const dependency of graph.get(name) ?? []) if (graph.has(dependency)) visit(dependency, [...path, name]);
		done.add(name);
	};
	for (const name of graph.keys()) visit(name, []);
};
