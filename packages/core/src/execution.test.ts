import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type ModelTarget, ReviewOptionsSchema } from "@hunkyard/domain";
import { captureSnapshot, captureStaged } from "@hunkyard/git";
import { createSqliteSessionStore } from "@hunkyard/storage";
import { createGitFixture } from "@hunkyard/testing";
import { expect, test } from "vitest";
import type { ReviewProgress } from "./execution";
import { createReviewService } from "./review-service";

test("execute forwards real-time specialist progress and orchestration snapshots to onProgress", async () => {
	const fixture = await createGitFixture();
	try {
		await writeFile(join(fixture.root, "logic.ts"), "export const add = (a: number, b: number) => a + b;\n");
		await fixture.git("add", "logic.ts");
		const target: ModelTarget = {
			provider: "ollama",
			model: "fixture",
			endpoint: "http://127.0.0.1:11434",
			repository: fixture.root,
			privacy: "local-only",
			cloudConsent: false,
			timeoutMs: 1000,
			maxTokens: 2000,
		};
		const policyHash = createHash("sha256")
			.update(JSON.stringify({ version: 1, instructions: [], sources: [], exclusions: [] }))
			.digest("hex");
		const service = createReviewService({
			root: fixture.root,
			store: createSqliteSessionStore(fixture.root),
			captureStaged,
			capture: captureSnapshot,
			loadTarget: async () => target,
			loadReviewOptions: async () => ReviewOptionsSchema.parse({}),
			resolvePolicy: async () => ({ version: 1, hash: policyHash, instructions: [], sources: [], exclusions: [] }),
			agent: {
				review: async ({ agentId, onProgress }) => {
					await onProgress?.({ stage: "request", attempt: 1 });
					await onProgress?.({ stage: "response", attempt: 1 });
					if (agentId === "verifier") return [];
					return [];
				},
			},
		});

		const session = await service.start({}, { profile: "standard", verify: false });
		const events: ReviewProgress[] = [];
		await service.execute(session.id, { onProgress: (update) => events.push(update) });

		const messages = events.map((event) => event.message);
		expect(messages).toContain("Agents queued");
		expect(messages).toContain("correctness: started");
		expect(messages).toContain("correctness: request (attempt 1)");
		expect(messages).toContain("correctness: completed");
		expect(messages).toContain("Agents finished");
		expect(events.some((event) => event.orchestration?.agents.some((agent) => agent.id === "correctness" && agent.status === "completed"))).toBe(
			true,
		);
	} finally {
		await fixture.dispose();
	}
});
