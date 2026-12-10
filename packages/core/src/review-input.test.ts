import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createCorrectnessReviewer } from "@hunkyard/agents";
import { collectContext, parseDiagnosticsText } from "@hunkyard/context";
import { type DiagnosticsBundle, type ModelTarget, ReviewOptionsSchema } from "@hunkyard/domain";
import { captureSnapshot, captureStaged, treeEntries } from "@hunkyard/git";
import { createSqliteSessionStore, validateSessionIntegrity } from "@hunkyard/storage";
import { createGitFixture } from "@hunkyard/testing";
import { expect, test } from "vitest";
import { createReviewService } from "./review-service";

test("prepareReviewInput freezes filtered diagnostics on the session, passes them to specialists/verifier, and enforces SQLite immutability", async () => {
	const fixture = await createGitFixture();
	try {
		await writeFile(join(fixture.root, "app.ts"), "export const sum = (a: number) => a + 1;\n");
		await writeFile(join(fixture.root, "skip.ts"), "export const skip = 1;\n");
		await fixture.git("add", "app.ts", "skip.ts");

		const parsed = parseDiagnosticsText({
			label: "tsc.log",
			repoRoot: fixture.root,
			content: [
				"app.ts(1,19): error TS2322: Fixture compiler diagnostic.",
				"skip.ts(1,14): error TS2322: Excluded file must be stripped.",
				"unmodified.ts(1,1): error TS2322: Outside snapshot must be stripped.",
			].join("\n"),
		});

		const prompts: string[] = [];
		let contextDiagnostics: DiagnosticsBundle | undefined;
		const target: ModelTarget = {
			provider: "ollama",
			model: "fixture",
			endpoint: "http://127.0.0.1:11434",
			repository: fixture.root,
			privacy: "local-only",
			cloudConsent: false,
			timeoutMs: 2000,
			maxTokens: 2000,
		};
		const exclusions = ["skip.ts"];
		const bundle = { version: 1 as const, instructions: [], sources: [], exclusions };
		const policy = { ...bundle, hash: createHash("sha256").update(JSON.stringify(bundle)).digest("hex") };
		const store = createSqliteSessionStore(fixture.root);
		const service = createReviewService({
			root: fixture.root,
			store,
			captureStaged,
			capture: captureSnapshot,
			loadTarget: async () => target,
			loadReviewOptions: async () => ReviewOptionsSchema.parse({}),
			resolvePolicy: async () => policy,
			diagnostics: [parsed],
			buildContext: async (snapshot, resolvedPolicy, contextTarget, _previous, diagnostics) => {
				contextDiagnostics = diagnostics;
				const entries = await treeEntries(snapshot.repoRoot, snapshot.indexTree);
				return collectContext(snapshot, resolvedPolicy, contextTarget, { entries, read: async () => null }, 24_000, { diagnostics });
			},
			agent: createCorrectnessReviewer({
				transport: async (_url, body) => {
					const messages = (body as { messages: { content: string }[] }).messages;
					prompts.push(messages[1]?.content ?? "");
					if (messages.at(-1)?.content.includes("Independent verifier")) return { message: { content: '{"accepted":[]}' } };
					return { message: { content: '{"findings":[]}' } };
				},
			}),
		});

		const created = await service.start({}, { profile: "standard", verify: true });
		expect(created.diagnostics?.items).toHaveLength(1);
		expect(created.diagnostics?.items[0]).toMatchObject({ tool: "tsc", file: "app.ts", line: 1, rule: "TS2322" });
		expect(contextDiagnostics?.items).toEqual(created.diagnostics?.items);

		await service.execute(created.id);
		const completed = await store.get(created.id);
		expect(completed?.status).toBe("completed");
		expect(completed?.diagnostics).toEqual(created.diagnostics);
		expect(prompts.length).toBeGreaterThan(0);
		for (const prompt of prompts) {
			expect(prompt).toContain("Fixture compiler diagnostic.");
			expect(prompt).not.toContain("skip.ts");
			expect(prompt).not.toContain("unmodified.ts");
		}

		await expect(
			store.save({
				...completed!,
				revision: completed!.revision + 1,
				diagnostics: {
					...completed!.diagnostics!,
					truncatedCount: 99,
				},
			}),
		).rejects.toThrow("immutable");
		expect(() =>
			validateSessionIntegrity({
				...completed!,
				diagnostics: {
					...completed!.diagnostics!,
					items: [{ tool: "tsc", file: "skip.ts", line: 1, severity: "error", message: "Excluded" }],
				},
			}),
		).toThrow("excluded");
		expect(() =>
			validateSessionIntegrity({
				...completed!,
				diagnostics: {
					...completed!.diagnostics!,
					items: [{ tool: "tsc", file: "unmodified.ts", line: 1, severity: "error", message: "Outside snapshot" }],
				},
			}),
		).toThrow("outside the frozen snapshot");

		const sameSnapshotRerun = await service.rerun(created.id, completed!.revision, { recapture: false });
		expect(sameSnapshotRerun?.diagnostics).toEqual(completed?.diagnostics);
		await service.execute(sameSnapshotRerun!.id);

		const afterRerun = await store.get(created.id);
		const recapturedRerun = await service.rerun(created.id, afterRerun!.revision, { recapture: true });
		expect(recapturedRerun?.diagnostics).toBeUndefined();
		await service.shutdown();
	} finally {
		await fixture.dispose();
	}
});
