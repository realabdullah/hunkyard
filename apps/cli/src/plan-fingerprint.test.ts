import { createReviewPlan } from "@hunkyard/core";
import { ModelTargetSchema, SnapshotSchema } from "@hunkyard/domain";
import { expect, test } from "vitest";
import { planFingerprint } from "./plan-fingerprint";

const target = ModelTargetSchema.parse({
	provider: "ollama",
	model: "qwen2.5-coder:14b",
	endpoint: "http://127.0.0.1:11434",
	privacy: "local-only",
	cloudConsent: false,
	repository: "/tmp/repo",
});

const snapshot = SnapshotSchema.parse({
	version: 2,
	id: "00000000-0000-4000-8000-000000000001",
	scope: "staged",
	repoRoot: "/tmp/repo",
	repositoryGitDir: "/tmp/repo/.git",
	headSha: "0123456789abcdef0123456789abcdef01234567",
	baseTree: "1111111111111111111111111111111111111111",
	indexTree: "2222222222222222222222222222222222222222",
	diffHash: "3333333333333333333333333333333333333333333333333333333333333333",
	gitVersion: "2.46.0",
	files: ["src/index.ts"],
	changes: [
		{
			oldPath: "src/index.ts",
			newPath: "src/index.ts",
			status: "M",
			binary: false,
			oldOid: "1111111111111111111111111111111111111111",
			newOid: "2222222222222222222222222222222222222222",
			oldMode: "100644",
			newMode: "100644",
			patch: "@@ -1 +1 @@\n-export const a = 1;\n+export const a = 2;\n",
		},
	],
	sources: [],
	diff: "diff --git a/src/index.ts b/src/index.ts\n@@ -1 +1 @@\n-export const a = 1;\n+export const a = 2;\n",
	createdAt: "2026-12-09T00:00:00.000Z",
});

test("planFingerprint stays stable across adaptive snapshot classification and changes when destinations or options change", () => {
	const preCapture = createReviewPlan(target, { profile: "standard" });
	const postCapture = createReviewPlan(target, { profile: "standard" }, snapshot);
	expect(postCapture.classification).toBeDefined();
	expect(planFingerprint(postCapture)).toBe(planFingerprint(preCapture));

	const changedModel = createReviewPlan({ ...target, model: "llama3.1:8b" }, { profile: "standard" });
	expect(planFingerprint(changedModel)).not.toBe(planFingerprint(preCapture));

	const changedRoute = createReviewPlan(target, {
		profile: "standard",
		agentModels: { security: { model: "llama3.1:8b" } },
	});
	expect(planFingerprint(changedRoute)).not.toBe(planFingerprint(preCapture));

	const changedProfile = createReviewPlan(target, { profile: "deep" });
	expect(planFingerprint(changedProfile)).not.toBe(planFingerprint(preCapture));
});
