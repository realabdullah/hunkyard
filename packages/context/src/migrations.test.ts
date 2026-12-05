import { expect, test } from "vitest";
import { migrateUserConfig } from "./migrations";

test("config migrations preserve explicit consent, refuse unknown versions and never infer source consent", () => {
	const input = { cloudConsent: { repo: true } };
	const migration = migrateUserConfig(input);
	expect(migration).toMatchObject({ fromVersion: 0, toVersion: 1, changed: true });
	expect(migration.config.cloudConsent.repo).toBe(true);
	expect(migration.config.contextCloudConsent).toEqual({});
	expect(input).toEqual({ cloudConsent: { repo: true } });
	expect(migrateUserConfig(migration.config).changed).toBe(false);
	expect(() => migrateUserConfig({ version: 2 })).toThrow(/Unsupported/);
	expect(() => migrateUserConfig({ version: 1, telemetry: true })).toThrow();
});
