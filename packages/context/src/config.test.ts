import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createGitFixture, withStagedChange, withUserConfig } from "@hunkyard/testing";
import { expect, test, vi } from "vitest";
import { configPath, loadTarget, repositoryKey, updateConfig } from "./config";

test("user consent config cannot live inside the repository", async () => {
	await withStagedChange(async ({ root }) => {
		process.env.HUNKYARD_USER_CONFIG = join(root, "user-config.json");
		await expect(updateConfig(root, { allowCloud: true })).rejects.toThrow("outside");
		process.env.HUNKYARD_USER_CONFIG = join(root, "..private", "config.json");
		await expect(loadTarget(root)).rejects.toThrow(/outside/);
	});
});

test("cloud consent saved before related-source sharing does not authorize it; consent must be renewed explicitly", async () =>
	withUserConfig(async ({ root }) => {
		await writeFile(
			configPath(),
			JSON.stringify({
				version: 1,
				model: {
					provider: "openai",
					endpoint: "https://api.openai.com",
					model: "fixture",
					privacy: "cloud-allowed",
				},
				cloudConsent: { [repositoryKey(root)]: true },
			}),
		);
		expect((await loadTarget(root)).cloudConsent).toBe(false);
		const renewed = await updateConfig(root, { allowCloud: true });
		expect(renewed.cloudConsent).toBe(true);
		expect((await updateConfig(root, { allowCloud: false })).cloudConsent).toBe(false);
	}));

test("a config write keeps the unversioned original as a backup, grants no new consent and refuses unknown versions", async () => {
	const fixture = await createGitFixture();
	const directory = await mkdtemp(join(tmpdir(), "hunkyard-config-migration-"));
	const config = join(directory, "config.json");
	const original = JSON.stringify({ rules: ["Keep public APIs typed."], cloudConsent: {} });
	vi.stubEnv("HUNKYARD_USER_CONFIG", config);
	try {
		await writeFile(config, original);
		await loadTarget(fixture.root);
		expect(await readFile(config, "utf8")).toBe(original);
		await updateConfig(fixture.root, { rules: ["Keep public APIs typed."] });
		expect(await readFile(`${config}.v0.bak`, "utf8")).toBe(original);
		expect(JSON.parse(await readFile(config, "utf8"))).toMatchObject({
			version: 1,
			contextCloudConsent: {},
		});
		await writeFile(config, '{"version":99}');
		await expect(updateConfig(fixture.root, { rules: [] })).rejects.toThrow(/Unsupported/);
		expect(await readFile(config, "utf8")).toBe('{"version":99}');
	} finally {
		vi.unstubAllEnvs();
		await fixture.dispose();
		await rm(directory, { recursive: true, force: true });
	}
});
