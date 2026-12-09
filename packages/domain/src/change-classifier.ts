import { z } from "zod";
import { diffSections } from "./ranges";
import type { AgentId, ReviewOptions } from "./review-plan";
import type { ReviewSnapshot } from "./snapshot";

export const ChangeKindSchema = z.enum(["frontend", "data", "infrastructure", "api", "concurrency", "dependencies", "tests", "docs", "generated"]);
export type ChangeKind = z.infer<typeof ChangeKindSchema>;

export const ChangeSizeSchema = z.enum(["trivial", "small", "medium", "large"]);
export type ChangeSize = z.infer<typeof ChangeSizeSchema>;

export const ChangeRiskSchema = z.enum(["low", "medium", "high"]);
export type ChangeRisk = z.infer<typeof ChangeRiskSchema>;

export const ChangeClassificationSchema = z.object({
	languages: z.array(z.string().min(1)).max(32),
	kinds: z.array(ChangeKindSchema).max(16),
	changedLines: z.number().int().nonnegative(),
	changedFiles: z.number().int().nonnegative(),
	size: ChangeSizeSchema,
	risk: ChangeRiskSchema,
});
export type ChangeClassification = z.infer<typeof ChangeClassificationSchema>;

const extensionLanguages: Record<string, string> = {
	ts: "typescript",
	tsx: "typescript",
	mts: "typescript",
	cts: "typescript",
	js: "javascript",
	jsx: "javascript",
	mjs: "javascript",
	cjs: "javascript",
	py: "python",
	pyi: "python",
	go: "go",
	rs: "rust",
	java: "java",
	kt: "kotlin",
	kts: "kotlin",
	cs: "csharp",
	rb: "ruby",
	rake: "ruby",
	php: "php",
	c: "c-cpp",
	h: "c-cpp",
	cc: "c-cpp",
	cpp: "c-cpp",
	cxx: "c-cpp",
	hpp: "c-cpp",
	hh: "c-cpp",
	swift: "swift",
	sql: "sql",
	tf: "hcl",
	tfvars: "hcl",
	hcl: "hcl",
	yml: "yaml",
	yaml: "yaml",
	sh: "bash",
	bash: "bash",
	zsh: "bash",
	vue: "vue",
	svelte: "svelte",
	css: "css",
	scss: "css",
	html: "html",
	proto: "protobuf",
	graphql: "graphql",
	gql: "graphql",
};

const lockfilePattern =
	/(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb|Cargo\.lock|go\.sum|poetry\.lock|uv\.lock|Pipfile\.lock|Gemfile\.lock|composer\.lock|gradle\.lockfile|Package\.resolved|packages\.lock\.json|flake\.lock)$/i;
const manifestPattern =
	/(?:^|\/)(?:package\.json|go\.mod|Cargo\.toml|pyproject\.toml|requirements[^/]*\.txt|Pipfile|Gemfile|composer\.json|pom\.xml|build\.gradle(?:\.kts)?|Package\.swift|[^/]+\.csproj|Directory\.Packages\.props|flake\.nix)$/i;
const generatedPattern = /(?:^|\/)(?:dist|build)\/|\.(?:min\.(?:js|css)|pb\.go|generated\.[^/]+)$|_pb2\.py$/i;
const docsPattern = /\.(?:md|mdx|rst|txt|adoc)$|(?:^|\/)(?:README|CHANGELOG|LICENSE|CONTRIBUTING|AUTHORS)(?:\.[^/]+)?$|(?:^|\/)docs\//i;
const testPattern =
	/(?:^|\/)(?:tests?|__tests__|specs?)\/|(?:\.(?:test|spec)|_test|_spec)\.[^/]+$|(?:^|\/)test_[^/]+\.py$|(?:Test|Tests|Spec)\.(?:java|kt|cs|swift|rb|php)$/;
const frontendExt = /\.(?:tsx|jsx|vue|svelte|astro|css|scss|sass|less|html|htm)$/i;
const frontendDir = /(?:^|\/)(?:components|pages|views|layouts|screens|styles|ui|frontend|templates)\//i;
const dataPath =
	/\.(?:sql|prisma|dbml)$|(?:^|\/)(?:migrations?|migrate|schemas?|seeds?|alembic|flyway|liquibase|drizzle|knex|prisma)\/|(?:^|\/)(?:schema\.(?:rb|prisma|sql)|structure\.sql|models\.py)$/i;
const dataDiff = /\b(?:CREATE|ALTER|DROP)\s+(?:TABLE|INDEX|COLUMN|SCHEMA|CONSTRAINT|TRIGGER|VIEW)\b/i;
const infraPath =
	/\.(?:tf|tfvars|hcl|bicep|sh|bash|zsh|dockerfile)$|(?:^|\/)(?:Dockerfile(?:\.[^/]+)?|docker-compose[^/]*\.ya?ml|Makefile|Justfile|Jenkinsfile|Vagrantfile|Tiltfile|Chart\.yaml|values(?:\.[^/]+)?\.ya?ml|helmfile\.ya?ml|kustomization\.ya?ml|pulumi\.ya?ml|serverless\.ya?ml)$|(?:^|\/)(?:\.github\/workflows|\.gitlab-ci|\.circleci|terraform|infra|infrastructure|deploy|deployment|k8s|kubernetes|helm|charts|ansible|packer|pulumi|docker)\//i;
const infraYamlDiff =
	/\b(?:apiVersion:|runs-on:|permissions:|kind:\s*(?:Deployment|Service|Ingress|StatefulSet|Role|ClusterRole|DaemonSet|CronJob))\b/;
const apiPath =
	/\.(?:proto|graphql|gql|thrift|avsc)$|(?:^|\/)(?:openapi|swagger)\.(?:ya?ml|json)$|(?:^|\/)(?:apis?|routes?|routers?|controllers?|handlers?|endpoints?|resolvers?|rpc|grpc|graphql|rest|webhooks?)\//i;
const apiDiff =
	/(?:@(?:Get|Post|Put|Delete|Patch|RequestMapping|app\.route|router\.)|\b(?:app|router)\.(?:get|post|put|delete|patch)\s*\(|\bhttp\.HandleFunc\b|\bServeHTTP\s*\()/;
const concurrencyDiff =
	/\b(?:go\s+[A-Za-z_]\w*|chan\b|sync\.(?:Mutex|RWMutex|WaitGroup|Once|Cond|Pool|Map)\b|atomic\.[A-Za-z_]\w*|Arc<|Mutex<|RwLock<|Atomic(?:Bool|Isize|Usize|I\d+|U\d+|Ptr)\b|Condvar\b|mpsc::|tokio::spawn\b|synchronized\b|volatile\b|ConcurrentHashMap\b|ReentrantLock\b|ExecutorService\b|CompletableFuture\b|CountDownLatch\b|CoroutineScope\b|Dispatchers\.[A-Za-z_]\w*|threading\.[A-Za-z_]\w*|multiprocessing\.[A-Za-z_]\w*|asyncio\.(?:gather|create_task|Lock|Semaphore|Queue)\b|ThreadPoolExecutor\b|ProcessPoolExecutor\b|pthread_\w+|std::(?:thread|mutex|lock_guard|unique_lock|atomic|condition_variable)\b|ConcurrentDictionary\b|SemaphoreSlim\b|ReaderWriterLockSlim\b|Interlocked\.[A-Za-z_]\w*|Task\.WhenAll\b|Parallel\.For\b|DispatchQueue\b|NSLock\b|TaskGroup\b|SharedArrayBuffer\b|Atomics\.[A-Za-z_]\w*|Promise\.(?:all|race|allSettled)\b)/;
const securitySensitivePath =
	/(?:^|\/)(?:auth|oauth|jwt|crypto|crypt|secret|token|session|permission|rbac|acl|policy|security|middleware|sanitize|escape|tls|ssl|cert|proxy|firewall)/i;

const languageOf = (path: string): string | null => {
	const name = path.split("/").pop() ?? "";
	if (/^Dockerfile(?:\.|$)/i.test(name)) return "dockerfile";
	const dot = name.lastIndexOf(".");
	if (dot < 0) return null;
	return extensionLanguages[name.slice(dot + 1).toLowerCase()] ?? null;
};

const addedLinesByPath = (snapshot: ReviewSnapshot): Map<string, string> => {
	const added = new Map<string, string>();
	for (const section of diffSections(snapshot)) {
		const path = section.newPath ?? section.oldPath;
		if (!path) continue;
		const lines = section.text
			.split("\n")
			.filter((line) => line.startsWith("+") && !line.startsWith("+++ "))
			.map((line) => line.slice(1));
		if (lines.length) added.set(path, lines.join("\n"));
	}
	return added;
};

const countChangedLines = (diff: string): number => {
	let count = 0;
	for (const line of diff.split("\n")) {
		const isAdd = line.startsWith("+") && !line.startsWith("+++ ");
		const isDel = line.startsWith("-") && !line.startsWith("--- ");
		if (isAdd || isDel) count += 1;
	}
	return count;
};

type FileContext = { path: string; added: string; isLock: boolean; isGen: boolean; isDoc: boolean; isTst: boolean };

const kindMatchers: readonly (readonly [ChangeKind, (ctx: FileContext) => boolean])[] = [
	["generated", (ctx) => ctx.isGen],
	["docs", (ctx) => ctx.isDoc],
	["tests", (ctx) => ctx.isTst],
	["dependencies", (ctx) => ctx.isLock || manifestPattern.test(ctx.path)],
	["frontend", (ctx) => frontendExt.test(ctx.path) || (!ctx.isDoc && !ctx.isTst && frontendDir.test(ctx.path))],
	["data", (ctx) => dataPath.test(ctx.path) || (!ctx.isDoc && !ctx.isTst && dataDiff.test(ctx.added))],
	["infrastructure", (ctx) => infraPath.test(ctx.path) || (/\.ya?ml$/i.test(ctx.path) && infraYamlDiff.test(ctx.added))],
	["api", (ctx) => !ctx.isDoc && !ctx.isTst && (apiPath.test(ctx.path) || apiDiff.test(ctx.added))],
	["concurrency", (ctx) => !ctx.isDoc && !ctx.isGen && concurrencyDiff.test(ctx.added)],
];

const classifyFile = (path: string, added: string, kinds: Set<ChangeKind>) => {
	const isLock = lockfilePattern.test(path);
	const ctx: FileContext = {
		path,
		added,
		isLock,
		isGen: isLock || generatedPattern.test(path),
		isDoc: docsPattern.test(path),
		isTst: testPattern.test(path),
	};
	for (const [kind, match] of kindMatchers) if (match(ctx)) kinds.add(kind);
};

const nonProdKinds = new Set<ChangeKind>(["docs", "tests", "generated"]);

const classifySize = (changedLines: number, changedFiles: number, kinds: Set<ChangeKind>): ChangeSize => {
	const nonProdOnly = kinds.size > 0 && [...kinds].every((kind) => nonProdKinds.has(kind));
	if ((changedLines <= 10 && changedFiles <= 2) || (nonProdOnly && changedLines <= 60)) return "trivial";
	if (changedLines <= 60 && changedFiles <= 5) return "small";
	if (changedLines <= 250 && changedFiles <= 15) return "medium";
	return "large";
};

const classifyRisk = (size: ChangeSize, kinds: Set<ChangeKind>, paths: string[]): ChangeRisk => {
	const highKind = kinds.has("data") || kinds.has("infrastructure") || kinds.has("concurrency");
	const hasManifest = paths.some((path) => manifestPattern.test(path));
	const hasSecurityPath = paths.some((path) => securitySensitivePath.test(path));
	if (size === "large" || highKind || hasManifest || hasSecurityPath) return "high";
	if (size === "trivial") return "low";
	return "medium";
};

export const classifyChange = (snapshot: ReviewSnapshot): ChangeClassification => {
	const paths = snapshot.changes.map((change) => change.newPath ?? change.oldPath).filter((path): path is string => path !== null);
	const added = addedLinesByPath(snapshot);
	const languages = new Set<string>();
	const kinds = new Set<ChangeKind>();
	for (const path of paths) {
		const language = languageOf(path);
		if (language) languages.add(language);
		classifyFile(path, added.get(path) ?? "", kinds);
	}
	const changedLines = countChangedLines(snapshot.diff);
	const changedFiles = snapshot.changes.length;
	const size = classifySize(changedLines, changedFiles, kinds);
	const risk = classifyRisk(size, kinds, paths);
	return {
		languages: [...languages].sort(),
		kinds: [...kinds].sort(),
		changedLines,
		changedFiles,
		size,
		risk,
	};
};

const domainSpecialists: readonly (readonly [ChangeKind, AgentId])[] = [
	["data", "data"],
	["infrastructure", "infrastructure"],
	["api", "api"],
	["concurrency", "concurrency"],
	["dependencies", "dependencies"],
];

const matchedDomainSpecialists = (kinds: ReadonlySet<ChangeKind>): AgentId[] =>
	domainSpecialists.filter(([kind]) => kinds.has(kind)).map(([, agent]) => agent);

const selectSpecialists = (profile: ReviewOptions["profile"], classification: ChangeClassification): AgentId[] => {
	if (profile === "quick") return ["correctness"];
	const kinds = new Set(classification.kinds);
	const trivialLow = classification.size === "trivial" && classification.risk === "low";
	if (profile === "standard") {
		if (trivialLow) return ["correctness"];
		return ["correctness", "security", ...(kinds.has("frontend") ? (["frontend"] as const) : []), ...matchedDomainSpecialists(kinds)];
	}
	if (trivialLow) return ["correctness", "security"];
	return [
		"correctness",
		"security",
		...(kinds.has("frontend") ? (["frontend"] as const) : []),
		"architecture",
		...(kinds.has("tests") ? (["testing"] as const) : []),
		...matchedDomainSpecialists(kinds),
	];
};

export const adaptiveAgents = (options: ReviewOptions, classification: ChangeClassification): AgentId[] => {
	if (options.workflow) return options.workflow.nodes.map((node) => node.agent);
	const specialists = selectSpecialists(options.profile, classification);
	return options.verify ? [...specialists, "verifier"] : specialists;
};

/** scales per-reviewer read-only tool call budget with change risk and size. */
export const scaledToolBudget = (classification: ChangeClassification): number => {
	if (classification.risk === "high" || classification.size === "large") return 6;
	if (classification.risk === "low" && classification.size === "trivial") return 2;
	return 4;
};
