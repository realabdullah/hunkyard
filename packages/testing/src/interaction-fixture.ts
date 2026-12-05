import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createReviewService } from "@hunkyard/core";
import type { ModelTarget } from "@hunkyard/domain";
import { captureSnapshot, captureStaged, createPatchAdapter } from "@hunkyard/git";
import { withSessionRules } from "@hunkyard/server/context";
import { createSqliteSessionStore } from "@hunkyard/storage";
import { createGitFixture } from "./git-fixture";

export const createInteractionFixture = async (twoFindings = false) => {
	const fixture = await createGitFixture();
	await writeFile(join(fixture.root, "example.ts"), "export const value = 2;\n");
	await fixture.git("add", "example.ts");
	const target: ModelTarget = {
		provider: "ollama",
		model: "fixture",
		endpoint: "http://127.0.0.1:11434",
		repository: fixture.root,
		privacy: "local-only",
		cloudConsent: false,
		timeoutMs: 1000,
		maxTokens: 1000,
	};
	const store = createSqliteSessionStore(fixture.root);
	let reportFindings = true;
	const service = createReviewService({
		root: fixture.root,
		store,
		captureStaged,
		capture: captureSnapshot,
		loadTarget: async () => target,
		resolvePolicy: async () => ({
			version: 1,
			hash: createHash("sha256")
				.update(JSON.stringify({ version: 1, instructions: [], sources: [], exclusions: [] }))
				.digest("hex"),
			instructions: [],
			sources: [],
			exclusions: [],
		}),
		agent: {
			review: async () =>
				reportFindings
					? [
							{
								file: "example.ts",
								line: 1,
								side: "new",
								severity: "high",
								title: "Seeded issue",
								explanation: "A fixture issue",
								evidence: "export const value = 2;",
								recommendation: "Use 3",
							},
							...(twoFindings
								? [
										{
											file: "example.ts",
											line: 1,
											side: "new" as const,
											severity: "low" as const,
											title: "Second preference",
											explanation: "Another fixture issue",
											evidence: "export const value = 2;",
											recommendation: "Use 3",
										},
									]
								: []),
						]
					: [],
		},
		applySessionRules: withSessionRules,
		patch: createPatchAdapter(fixture.root),
		respond: async () => ({ text: "Suggested answer, no verified tests.", target }),
	});
	const initial = await service.start();
	await service.execute(initial.id);
	const session = await service.get(initial.id);
	if (!session?.findings[0]) throw new Error("Missing review");
	return {
		...fixture,
		service,
		store,
		session,
		finding: session.findings[0],
		target,
		omitFindings: () => {
			reportFindings = false;
		},
	};
};
