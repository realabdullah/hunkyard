import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { loadProviderSecret, providerSecretPath, saveProviderSecret } from "./secrets";

test("provider secrets are private, separate, removable and refused inside repo or symlink escapes", async () => {
	const directory = await mkdtemp(join(tmpdir(), "hunkyard-secret-test-"));
	const previous = process.env.HUNKYARD_USER_CONFIG;
	const root = join(directory, "repo");
	await mkdir(root);
	process.env.HUNKYARD_USER_CONFIG = join(directory, "private", "config.json");
	try {
		await saveProviderSecret(root, "openai", "fixture-secret");
		expect(await loadProviderSecret(root, "openai")).toBe("fixture-secret");
		expect(await readFile(providerSecretPath(), "utf8")).toBe('{"openai":"fixture-secret"}');
		// Windows has no POSIX mode bits; the user profile ACL keeps the file private there.
		if (process.platform !== "win32") {
			await chmod(providerSecretPath(), 0o644);
			await expect(loadProviderSecret(root, "openai")).rejects.toThrow("private permissions");
			await chmod(providerSecretPath(), 0o600);
		}
		await saveProviderSecret(root, "openai", null);
		expect(await loadProviderSecret(root, "openai")).toBeUndefined();
		process.env.HUNKYARD_USER_CONFIG = join(root, "config.json");
		await expect(saveProviderSecret(root, "openai", "fixture-secret")).rejects.toThrow("outside");
		await symlink(root, join(directory, "link"));
		process.env.HUNKYARD_USER_CONFIG = join(directory, "link", "nested", "config.json");
		await expect(saveProviderSecret(root, "openai", "fixture-secret")).rejects.toThrow("outside");
	} finally {
		if (previous === undefined) delete process.env.HUNKYARD_USER_CONFIG;
		else process.env.HUNKYARD_USER_CONFIG = previous;
		await rm(directory, { recursive: true, force: true });
	}
});

test("corrupt private credential JSON and unexpected keys never disclose credential excerpts", async () => {
	const directory = await mkdtemp(join(tmpdir(), "hunkyard-secret-error-"));
	const root = join(directory, "repo");
	await mkdir(root);
	const previous = process.env.HUNKYARD_USER_CONFIG;
	process.env.HUNKYARD_USER_CONFIG = join(directory, "private", "config.json");
	try {
		await saveProviderSecret(root, "openai", "fixture-secret");
		for (const malformed of ['{"openai": fixture-secret}', '{"fixture-secret":"value"}']) {
			await writeFile(providerSecretPath(), malformed, { mode: 0o600 });
			await expect(loadProviderSecret(root, "openai")).rejects.toThrow("Invalid provider secret file.");
			await expect(loadProviderSecret(root, "openai")).rejects.not.toThrow("fixture-secret");
		}
	} finally {
		if (previous === undefined) delete process.env.HUNKYARD_USER_CONFIG;
		else process.env.HUNKYARD_USER_CONFIG = previous;
		await rm(directory, { recursive: true, force: true });
	}
});
