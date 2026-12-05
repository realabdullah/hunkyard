import { createHash } from "node:crypto";
import type { PluginManifest, ReviewPolicyBundle } from "@hunkyard/domain";

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

export const assertPluginGranted = (manifest: PluginManifest, grants: string[]) => {
	const missing = manifest.permissions.find((permission) => !grants.includes(permission));
	if (missing) throw new Error(`Plugin requires ${missing}.`);
};

export const withPluginPolicy = (policy: ReviewPolicyBundle, manifest: PluginManifest) => {
	const { hash: _hash, ...data } = policy;
	const content = JSON.stringify(manifest);
	const source = { path: `plugin://${manifest.id}@${manifest.version}`, hash: sha256(content), truncated: false, format: "plugin-api-v1", content };
	const bundle = { plugin: manifest, ...data, sources: [...data.sources, source] };
	return { ...bundle, hash: sha256(JSON.stringify(bundle)) };
};
