import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, lstat, mkdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { isHostedProvider, ModelConfigSchema, type ModelTarget, ReviewOptionsSchema } from "@hunkyard/domain";
import { migrateUserConfig } from "./migrations";

export const configPath = () => process.env.HUNKYARD_USER_CONFIG || join(homedir(), ".config", "hunkyard", "config.json");
export const isMissing = (error: unknown) => error instanceof Error && "code" in error && error.code === "ENOENT";
export const readJson = async (path: string): Promise<unknown> => {
	try {
		const info = await lstat(path);
		if (info.isSymbolicLink() || !info.isFile() || info.size > 64_000) throw new Error("Unsafe configuration file.");
		return JSON.parse(await readFile(path, "utf8")) as unknown;
	} catch (error) {
		if (isMissing(error)) return {};
		throw error;
	}
};
export const repositoryKey = (root: string): string => createHash("sha256").update(root).digest("hex");
const parseUser = (value: unknown) => migrateUserConfig(value).config;
export const assertOutsideRepo = async (root: string, location = configPath()): Promise<void> => {
	const canonicalRoot = await realpath(root);
	const path = resolve(location);
	let parent = dirname(path);
	let canonicalParent: string;
	for (;;) {
		try {
			canonicalParent = await realpath(parent);
			break;
		} catch (error) {
			if (!isMissing(error)) throw error;
			const next = dirname(parent);
			if (next === parent) throw error;
			parent = next;
		}
	}
	const canonicalPath = resolve(canonicalParent, relative(parent, path));
	for (const location of [path, canonicalPath]) {
		const local = relative(canonicalRoot, location);
		if (!isAbsolute(local) && local !== ".." && !local.startsWith(`..${sep}`))
			throw new Error("User configuration and provider secrets must be stored outside the reviewed repository.");
	}
};
type UserConfig = ReturnType<typeof parseUser>;
const approvedOrigins = (config: UserConfig, key: string) =>
	config.cloudDestinations?.[key] ?? (config.cloudConsent[key] && config.contextCloudConsent?.[key] ? ["https://api.openai.com"] : []);
export const loadTarget = async (root: string): Promise<ModelTarget> => {
	await assertOutsideRepo(root);
	const config = parseUser(await readJson(configPath()));
	const key = repositoryKey(root);
	const approvedHostedOrigins = approvedOrigins(config, key);
	return {
		...config.model,
		approvedHostedOrigins,
		repository: key,
		cloudConsent:
			config.cloudConsent[key] === true &&
			config.contextCloudConsent?.[key] === true &&
			(!isHostedProvider(config.model.provider) || approvedHostedOrigins.includes(new URL(config.model.endpoint).origin)),
	};
};
export const loadReviewOptions = async (root: string) => {
	await assertOutsideRepo(root);
	return ReviewOptionsSchema.parse(parseUser(await readJson(configPath())).review ?? {});
};
export const globalRules = async (): Promise<string[]> => parseUser(await readJson(configPath())).rules;
const backUpBeforeMigration = async (path: string) => {
	try {
		await copyFile(path, `${path}.v0.bak`, constants.COPYFILE_EXCL);
	} catch (error) {
		if (!isMissing(error)) throw error;
	}
};
const setCloudConsent = (config: UserConfig, key: string, options: { allowCloud: boolean; previousOrigins: string[] }) => {
	config.cloudDestinations ??= {};
	const destinations = isHostedProvider(config.model.provider) ? [new URL(config.model.endpoint).origin] : [];
	config.cloudDestinations[key] = options.allowCloud ? [...new Set([...options.previousOrigins, ...destinations])] : [];
	config.cloudConsent[key] = options.allowCloud;
	config.contextCloudConsent ??= {};
	config.contextCloudConsent[key] = options.allowCloud;
};
const applyUpdate = (config: UserConfig, key: string, update: { model?: unknown; allowCloud?: boolean; rules?: string[]; review?: unknown }) => {
	const previousOrigins = approvedOrigins(config, key);
	if (update.model) config.model = ModelConfigSchema.parse(update.model);
	if (update.review) config.review = ReviewOptionsSchema.parse(update.review);
	if (update.rules) config.rules = update.rules;
	if (update.allowCloud !== undefined) setCloudConsent(config, key, { allowCloud: update.allowCloud, previousOrigins });
};
export const updateConfig = async (root: string, update: Parameters<typeof applyUpdate>[2]) => {
	await assertOutsideRepo(root);
	const path = configPath();
	await mkdir(dirname(path), { recursive: true, mode: 0o700 });
	const lock = `${path}.lock`;
	try {
		await mkdir(lock);
	} catch {
		throw new Error("User configuration is locked by another writer.");
	}
	const temp = `${path}.${randomUUID()}.tmp`;
	try {
		const migration = migrateUserConfig(await readJson(configPath()));
		if (migration.changed) await backUpBeforeMigration(path);
		applyUpdate(migration.config, repositoryKey(root), update);
		await writeFile(temp, JSON.stringify(migration.config, null, 2), { mode: 0o600, flag: "wx" });
		await rename(temp, path);
	} finally {
		await rm(temp, { force: true });
		await rm(lock, { recursive: true });
	}
	return loadTarget(root);
};
