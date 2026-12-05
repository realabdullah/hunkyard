import { ModelTargetSchema, PluginManifestSchema } from "@hunkyard/domain";
import { fixtureSnapshot } from "@hunkyard/testing";
import { expect, test } from "vitest";
import { createPluginReviewer } from "./plugin";
import type { ReviewAgent } from "./review-agent";

const manifest = {
	apiVersion: 1,
	id: "resource-lifetime",
	version: "1.0.0",
	description: "Find resource leaks.",
	permissions: ["snapshot:read"],
	instructions: "Find leaks in changed lines.",
};
test("plugin policy fails closed on capabilities and removes related source without losing admission limits", async () => {
	expect(() => PluginManifestSchema.parse({ ...manifest, permissions: ["network:fetch"] })).toThrow();
	expect(() => PluginManifestSchema.parse({ ...manifest, apiVersion: 2 })).toThrow();
	expect(() => PluginManifestSchema.parse({ ...manifest, command: "arbitrary shell" })).toThrow();
	expect(() => createPluginReviewer(manifest, [], { review: async () => [] })).toThrow(/requires/);
	const snapshot = fixtureSnapshot("");
	let received: Parameters<ReviewAgent["review"]>[0] | undefined;
	const reviewer = createPluginReviewer(manifest, ["snapshot:read"], {
		review: async (input) => {
			received = input;
			return [];
		},
	});
	const context = {
		id: "context",
		createdAt: new Date().toISOString(),
		snapshotId: snapshot.id,
		policyHash: "policy",
		promptVersion: "correctness-v1" as const,
		files: snapshot.files,
		excludedFiles: [],
		redacted: true as const,
		maxInputTokens: 1000,
		entries: [
			{
				hash: "hash",
				path: "secret.ts",
				startLine: 1,
				endLine: 1,
				oid: snapshot.indexTree,
				text: "private related source",
				reason: "import" as const,
			},
		],
	};
	await reviewer.review({
		snapshot,
		context,
		instructions: [],
		target: ModelTargetSchema.parse({ repository: "fixture", cloudConsent: false }),
		exclusions: [],
		signal: new AbortController().signal,
	});
	expect(received?.context?.entries).toEqual([]);
	expect(received?.context?.files).toEqual(snapshot.files);
	expect(received?.instructions.join(" ")).toContain("resource-lifetime@1.0.0");
	expect(context.entries).toHaveLength(1);
});
