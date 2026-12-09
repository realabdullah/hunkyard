export type LanguagePack = {
	grammar?: { pkg: string; file: string };
	definitions: Record<string, string[]>;
	identifiers: string[];
	imports: string[];
	labelNames?: boolean;
	definitionPattern?: RegExp;
};

const wasm = (name: string) => ({ pkg: "tree-sitter-wasms", file: `out/tree-sitter-${name}.wasm` });
const functionValues = ["arrow_function", "function_expression", "function"];
const scriptDefinitions = {
	function_declaration: [],
	class_declaration: [],
	method_definition: [],
	interface_declaration: [],
	type_alias_declaration: [],
	enum_declaration: [],
	abstract_class_declaration: [],
	variable_declarator: functionValues,
};
const script = (name: string): LanguagePack => ({
	grammar: wasm(name),
	definitions: scriptDefinitions,
	identifiers: ["identifier", "property_identifier", "type_identifier"],
	imports: ["import_statement"],
});
const cLike = (name: string, extra: Record<string, string[]> = {}): LanguagePack => ({
	grammar: wasm(name),
	definitions: { function_definition: [], struct_specifier: [], enum_specifier: [], ...extra },
	identifiers: ["identifier", "type_identifier", "field_identifier"],
	imports: ["preproc_include"],
});

const packs: Record<string, LanguagePack> = {
	typescript: script("typescript"),
	tsx: script("tsx"),
	javascript: script("javascript"),
	python: {
		grammar: wasm("python"),
		definitions: { function_definition: [], class_definition: [] },
		identifiers: ["identifier"],
		imports: ["import_statement", "import_from_statement"],
	},
	go: {
		grammar: wasm("go"),
		definitions: { function_declaration: [], method_declaration: [], type_spec: [] },
		identifiers: ["identifier", "field_identifier", "type_identifier"],
		imports: ["import_spec"],
	},
	rust: {
		grammar: wasm("rust"),
		definitions: { function_item: [], struct_item: [], enum_item: [], trait_item: [] },
		identifiers: ["identifier", "type_identifier", "field_identifier"],
		imports: ["use_declaration"],
	},
	java: {
		grammar: wasm("java"),
		definitions: { method_declaration: [], class_declaration: [], interface_declaration: [], enum_declaration: [], constructor_declaration: [] },
		identifiers: ["identifier", "type_identifier"],
		imports: ["import_declaration"],
	},
	kotlin: {
		grammar: wasm("kotlin"),
		definitions: { function_declaration: [], class_declaration: [], object_declaration: [] },
		identifiers: ["simple_identifier", "type_identifier"],
		imports: ["import_header"],
	},
	csharp: {
		grammar: wasm("c_sharp"),
		definitions: {
			method_declaration: [],
			class_declaration: [],
			interface_declaration: [],
			struct_declaration: [],
			constructor_declaration: [],
			enum_declaration: [],
		},
		identifiers: ["identifier"],
		imports: ["using_directive"],
	},
	ruby: {
		grammar: wasm("ruby"),
		definitions: { method: [], singleton_method: [], class: [], module: [] },
		identifiers: ["identifier", "constant"],
		imports: [],
	},
	php: {
		grammar: wasm("php"),
		definitions: { function_definition: [], method_declaration: [], class_declaration: [], interface_declaration: [], trait_declaration: [] },
		identifiers: ["name"],
		imports: ["namespace_use_declaration"],
	},
	c: cLike("c"),
	cpp: cLike("cpp", { class_specifier: [] }),
	swift: {
		grammar: wasm("swift"),
		definitions: { function_declaration: [], class_declaration: [], protocol_declaration: [], init_declaration: [] },
		identifiers: ["simple_identifier", "type_identifier"],
		imports: ["import_declaration"],
	},
	bash: { grammar: wasm("bash"), definitions: { function_definition: [] }, identifiers: ["command_name"], imports: [] },
	hcl: {
		grammar: { pkg: "@tree-sitter-grammars/tree-sitter-hcl", file: "tree-sitter-hcl.wasm" },
		definitions: { block: [] },
		identifiers: ["identifier"],
		imports: [],
		labelNames: true,
	},
	yaml: { definitions: {}, identifiers: [], imports: [] },
	sql: {
		definitions: {},
		identifiers: [],
		imports: [],
		definitionPattern: /^\s*(?:create\s+(?:or\s+replace\s+)?(?:function|procedure|view|table)\s+(?:if\s+not\s+exists\s+)?|\{%-?\s*macro\s+)([\w.]+)/i,
	},
};

const extensions: Record<string, string> = {
	ts: "typescript",
	mts: "typescript",
	cts: "typescript",
	tsx: "tsx",
	js: "javascript",
	jsx: "javascript",
	mjs: "javascript",
	cjs: "javascript",
	py: "python",
	go: "go",
	rs: "rust",
	java: "java",
	kt: "kotlin",
	kts: "kotlin",
	cs: "csharp",
	rb: "ruby",
	php: "php",
	c: "c",
	h: "c",
	cc: "cpp",
	cpp: "cpp",
	cxx: "cpp",
	hpp: "cpp",
	hh: "cpp",
	swift: "swift",
	sh: "bash",
	bash: "bash",
	tf: "hcl",
	hcl: "hcl",
	tfvars: "hcl",
	yaml: "yaml",
	yml: "yaml",
	sql: "sql",
};

export const languageFor = (path: string): { id: string; pack: LanguagePack } | undefined => {
	const extension = path.split("/").pop()?.split(".").pop() ?? "";
	const id = Object.hasOwn(extensions, extension) ? extensions[extension] : undefined;
	const pack = id === undefined ? undefined : packs[id];
	return id === undefined || pack === undefined ? undefined : { id, pack };
};

export const coreGrammar = { pkg: "web-tree-sitter", file: "tree-sitter.wasm" };

export const grammarSources = [coreGrammar, ...Object.values(packs).flatMap((pack) => (pack.grammar ? [pack.grammar] : []))];

const testDirectory = /(^|\/)(tests?|__tests__|specs?|e2e)\//i;
const testSuffix = /[._-](test|spec)\.[^/]+$|(^|\/)test_[^/]*$|_test\.[^/]+$/i;
const camelTestSuffix = /[a-z0-9]Tests?\.[^/]+$/;

export const isTestPath = (path: string) => testDirectory.test(path) || testSuffix.test(path) || camelTestSuffix.test(path);
