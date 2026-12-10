import { readJson } from "@hunkyard/context";
import { PluginManifestSchema } from "@hunkyard/domain";
import { ensureLocalExcludes, getRepoRoot } from "@hunkyard/git";
import { createRuntime } from "@hunkyard/server/runtime";
import type { CliArgs } from "./args";
import { type RuntimeOptions, reviewGrantsFromArgs } from "./review-grants";

export type Repository = { args: CliArgs; root: string; grants: RuntimeOptions };
export type Runtime = Awaited<ReturnType<typeof createRuntime>>;

export const openRepository = async (args: CliArgs, { acceptsPlugin = false, readOnly = false } = {}): Promise<Repository> => {
	const root = await getRepoRoot(args.value("--repo") || process.env.HUNKYARD_REPO || process.cwd());
	if (!readOnly) await ensureLocalExcludes(root);
	const grants = await reviewGrantsFromArgs(args);
	if (args.has("--plugin") && !acceptsPlugin)
		throw new Error("Declarative plugins are supported by review only. Use an explicit new review for each plugin invocation.");
	return { args, root, grants };
};

const pluginOption = async ({ has, value }: CliArgs): Promise<RuntimeOptions> => {
	const file = value("--plugin");
	if (!file) return {};
	const manifest = PluginManifestSchema.parse(await readJson(file));
	return { plugin: { manifest, grants: has("--allow-plugin-context") ? ["snapshot:read", "context:read"] : ["snapshot:read"] } };
};

export const withRuntime = async <Result>({ args, root, grants }: Repository, writer: boolean, use: (runtime: Runtime) => Promise<Result>) => {
	const runtime = await createRuntime(root, { writer, ...grants, ...(await pluginOption(args)) });
	try {
		return await use(runtime);
	} finally {
		await runtime.close();
	}
};
