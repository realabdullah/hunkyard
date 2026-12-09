import { randomBytes } from "node:crypto";
import { basename } from "node:path";
import {
	createConversationResponder,
	createCorrectnessReviewer,
	createLocalEmbedder,
	listModels,
	probeModel,
	probeModelCapabilities,
} from "@hunkyard/agents";
import {
	globalRules,
	loadAuthorizedProviderSecret,
	loadReviewOptions,
	loadTarget,
	resolvePolicy,
	saveProviderSecret,
	scopedInstructions,
	updateConfig,
	withSharedPolicy,
} from "@hunkyard/context";
import { createReviewService } from "@hunkyard/core";
import type { ReviewServiceDependencies } from "@hunkyard/core/ports";
import {
	type ModelTarget,
	type PluginManifest,
	PluginManifestSchema,
	type PluginPermission,
	ReviewOptionsSchema,
	type ShareablePolicy,
	ShareablePolicySchema,
} from "@hunkyard/domain";
import {
	capturePullRequest,
	captureSnapshot,
	captureStaged,
	createPatchAdapter,
	ensureLocalExcludes,
	getRepoRoot,
	githubRepository,
} from "@hunkyard/git";
import { createGitHubProvider, ghTransport } from "@hunkyard/providers";
import { createSqliteSessionStore } from "@hunkyard/storage";
import { createApi } from "./app";
import { buildFrozenContext, createFrozenSnapshotTools, withSessionRules } from "./context";
import { listenOnLoopback } from "./listen";
import { assertPluginGranted, withPluginPolicy } from "./plugin-policy";
import { reviewDiagnosticWriter } from "./review-diagnostics";
import { serveWebAssets } from "./web-assets";

type RuntimeOptions = {
	writer?: boolean;
	sharedPolicy?: { policy: ShareablePolicy; granted: boolean };
	semantic?: Parameters<typeof createLocalEmbedder>[0];
	github?: ReviewServiceDependencies["github"];
	plugin?: { manifest: PluginManifest; grants: PluginPermission[] };
};

const parseSharedPolicy = (sharedPolicy: RuntimeOptions["sharedPolicy"]) => {
	if (!sharedPolicy) return undefined;
	if (sharedPolicy.granted !== true) throw new Error("Shared policy requires explicit per-run permission.");
	return ShareablePolicySchema.parse(sharedPolicy.policy);
};

const openStore = async (root: string, writer: boolean) => {
	if (writer) await ensureLocalExcludes(root);
	const store = createSqliteSessionStore(root);
	await store.assertHistoryMigrated();
	const lease = writer ? await store.acquireRuntime() : undefined;
	const recover = async () => {
		if (!writer) return 0;
		try {
			return await store.recover();
		} catch (error) {
			await lease?.release();
			throw error;
		}
	};
	return { store, lease, recovered: await recover() };
};

const gitHubPort = (root: string): NonNullable<ReviewServiceDependencies["github"]> => {
	const authorize = async () => {
		if ((await loadTarget(root)).privacy === "local-only") throw new Error("GitHub access was revoked by local-only mode.");
	};
	const github = createGitHubProvider(async (method, path, body) => {
		await authorize();
		return ghTransport(method, path, body);
	});
	return {
		repository: () => githubRepository(root),
		capture: async (request, exclusions) => capturePullRequest(root, await github.read(request), { exclusions, authorize }),
		head: github.head,
		findPublication: github.findPublication,
		publish: github.publish,
	};
};

export const createRuntime = async (cwd: string, options: RuntimeOptions = {}) => {
	const sharedPolicy = parseSharedPolicy(options.sharedPolicy);
	const semantic = options.semantic ? createLocalEmbedder(options.semantic) : undefined;
	const plugin = options.plugin;
	if (plugin) {
		PluginManifestSchema.parse(plugin.manifest);
		assertPluginGranted(plugin.manifest, plugin.grants);
	}
	const root = await getRepoRoot(cwd);
	const writer = options.writer !== false;
	const { store, lease, recovered } = await openStore(root, writer);
	const resolveSecret = (target: ModelTarget) => loadAuthorizedProviderSecret(root, target);
	const service = createReviewService({
		github: options.github ?? gitHubPort(root),
		root,
		captureStaged,
		capture: captureSnapshot,
		prepareInstructions: scopedInstructions,
		buildContext: (snapshot, policy, target, previous) => buildFrozenContext(snapshot, policy, target, previous, semantic),
		createSnapshotTools: createFrozenSnapshotTools,
		resolvePolicy: async (root, files) => {
			const base = await resolvePolicy(root, files);
			const policy = sharedPolicy ? withSharedPolicy(base, sharedPolicy) : base;
			return plugin ? withPluginPolicy(policy, plugin.manifest) : policy;
		},
		loadTarget,
		loadReviewOptions: async (root) => {
			const defaults = await loadReviewOptions(root);
			return sharedPolicy ? ReviewOptionsSchema.parse({ ...defaults, ...sharedPolicy.review }) : defaults;
		},
		agent: createCorrectnessReviewer({
			resolveSecret,
			onRejected: process.env.HUNKYARD_REVIEW_DIAGNOSTICS === "1" ? reviewDiagnosticWriter(root) : undefined,
		}),
		store,
		applySessionRules: withSessionRules,
		patch: createPatchAdapter(root),
		respond: createConversationResponder(() => loadTarget(root), { resolveSecret }),
		writable: writer,
	});
	let closed = false;
	return {
		root,
		service,
		recovered,
		store,
		close: async () => {
			if (closed) return;
			closed = true;
			try {
				await service.shutdown();
			} finally {
				await lease?.release();
			}
		},
	};
};

export const startServer = async (cwd: string, port = 4317, options: RuntimeOptions = {}) => {
	const runtime = await createRuntime(cwd, options);
	const { root, service } = runtime;
	const token = randomBytes(32).toString("hex");
	const origin = `http://127.0.0.1:${port}`;
	const resolveSecret = (target: ModelTarget) => loadAuthorizedProviderSecret(root, target);
	const app = createApi({
		service,
		token,
		origin,
		workspaceName: basename(root),
		target: () => loadTarget(root),
		configure: (model, allowCloud, extra) =>
			updateConfig(root, {
				...(model !== undefined ? { model } : {}),
				...(allowCloud !== undefined ? { allowCloud } : {}),
				...(extra?.review !== undefined ? { review: extra.review } : {}),
				...(extra?.rules !== undefined ? { rules: extra.rules } : {}),
			}),
		policy: async () => ({ policy: await resolvePolicy(root), userRules: await globalRules() }),
		probe: async () => probeModel(await loadTarget(root), { resolveSecret }),
		listModels: async ({ provider, endpoint }) => listModels(await loadTarget(root), provider, endpoint, undefined, resolveSecret),
		probeCapabilities: async () => probeModelCapabilities(await loadTarget(root), { resolveSecret }),
		secret: (provider, secret) => saveProviderSecret(root, provider, secret),
	});
	app.get("*", serveWebAssets);
	const close = await listenOnLoopback(app, port).catch(async (error: unknown) => {
		await runtime.close();
		throw error;
	});
	return {
		token,
		origin,
		root,
		service,
		close: async () => {
			await runtime.close();
			await close();
		},
	};
};
