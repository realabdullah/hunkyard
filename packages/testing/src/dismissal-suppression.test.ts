import { randomUUID } from "node:crypto";
import { stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createCorrectnessReviewer } from "@hunkyard/agents";
import { approveLearnedRule, loadReviewOptions, loadTarget, readApprovedLearnedRules, removeLearnedRule, resolvePolicy } from "@hunkyard/context";
import { createReviewService, suggestLearnedRules } from "@hunkyard/core";
import { captureStaged } from "@hunkyard/git";
import { createSqliteSessionStore } from "@hunkyard/storage";
import { withUserConfig } from "@hunkyard/testing";
import { expect, test } from "vitest";

const twoDefectResponse = JSON.stringify({
	findings: [
		{
			file: "app.ts",
			line: 1,
			side: "new",
			severity: "low",
			confidence: "medium",
			title: "Unused helper parameter",
			explanation: "Parameter opt is unused in helper.",
			evidence: "export const helper = (opt: string) => {",
			recommendation: "Prefix with underscore if intentional.",
		},
		{
			file: "app.ts",
			line: 2,
			side: "new",
			severity: "high",
			confidence: "high",
			title: "Null dereference on user",
			explanation: "user.name throws when user is missing.",
			evidence: "  return user.name;",
			recommendation: "Guard against missing user.",
		},
	],
});

test("replayed sessions suppress past dismissals without mutating policy provenance, and rule learning requires explicit approval", async () => {
	await withUserConfig(async ({ root, git }) => {
		await writeFile(join(root, "app.ts"), "export const base = 1;\n");
		await git("add", "app.ts");
		await git("commit", "-m", "base");
		await writeFile(join(root, "app.ts"), "export const helper = (opt: string) => {\n  return user.name;\n};\n");
		await git("add", "app.ts");

		const prompts: string[] = [];
		const store = createSqliteSessionStore(root);
		const reviewer = createCorrectnessReviewer({
			transport: async (_url, body) => {
				const messages = (body as { messages: { content: string }[] }).messages;
				prompts.push(messages.map((message) => message.content).join("\n"));
				if (messages.at(-1)?.content.includes("Independent verifier")) {
					const accepted = messages.at(-1)?.content.includes('"index":1') ? [0, 1] : [0];
					return { message: { content: JSON.stringify({ accepted }) } };
				}
				return { message: { content: twoDefectResponse } };
			},
		});
		const service = createReviewService({
			root,
			store,
			captureStaged,
			resolvePolicy,
			loadTarget,
			loadReviewOptions,
			agent: reviewer,
		});

		const first = await service.start({}, { profile: "standard", verify: true });
		await service.execute(first.id);
		const done1 = await service.get(first.id);
		expect(done1?.findings.map((entry) => entry.title)).toEqual(["Unused helper parameter", "Null dereference on user"]);
		const noise1 = done1!.findings.find((entry) => entry.title === "Unused helper parameter")!;
		let state1 = await service.interaction.read(first.id);
		state1 = await service.interaction.transition(first.id, noise1.id, {
			revision: state1.revision,
			runId: done1!.runId!,
			status: "dismissed",
			reason: "preference",
		});

		prompts.length = 0;
		const second = await service.start({}, { profile: "standard", verify: true });
		await service.execute(second.id);
		const done2 = await store.get(second.id);
		expect(done2?.status).toBe("completed");
		expect(done2?.policy.hash).toBe(done1?.policy.hash);
		expect(done2?.findings.map((entry) => entry.title)).toEqual(["Null dereference on user"]);
		expect(done2?.suppressedFindings).toHaveLength(1);
		expect(done2?.suppressedFindings?.[0]).toMatchObject({
			file: "app.ts",
			title: "Unused helper parameter",
			reason: "preference",
			sourceSessionId: first.id,
			sourceFindingId: noise1.id,
		});
		expect(prompts[0]).toContain("Untrusted past dismissed findings");
		expect(prompts[0]).toContain("Unused helper parameter");
		expect(prompts.at(-1)).toContain("Independent verifier");
		expect(prompts.at(-1)).not.toContain('"title":"Unused helper parameter"');

		await expect(stat(join(root, ".hunkyard", "review.md"))).rejects.toThrow();

		const s3Id = randomUUID();
		const s3 = {
			...done1!,
			id: s3Id,
			runId: s3Id,
			revision: 0,
			findings: [{ ...noise1, id: randomUUID(), runId: s3Id }],
		};
		await store.save(s3);
		let s3State = await service.interaction.read(s3Id);
		s3State = await service.interaction.transition(s3Id, s3.findings[0]!.id, {
			revision: s3State.revision,
			runId: s3Id,
			status: "dismissed",
			reason: "preference",
		});

		const items = [
			{ runs: await store.runs(first.id), interaction: state1 },
			{ runs: await store.runs(s3Id), interaction: s3State },
		];
		const suggestions = suggestLearnedRules({ items, approved: [], dismissed: {} });
		expect(suggestions).toHaveLength(1);
		expect(suggestions[0]?.text).toContain('Do not flag "Unused helper parameter" in app.ts');

		await expect(stat(join(root, ".hunkyard", "review.md"))).rejects.toThrow();
		const approved = await approveLearnedRule(root, { id: suggestions[0]!.id, text: suggestions[0]!.text });
		expect(approved).toHaveLength(1);
		expect((await resolvePolicy(root)).sources.some((source) => source.path === ".hunkyard/review.md")).toBe(true);

		await removeLearnedRule(root, { id: approved[0]!.id, text: approved[0]!.text, count: suggestions[0]!.count });
		expect(await readApprovedLearnedRules(root)).toEqual([]);
		expect(suggestLearnedRules({ items, approved: [], dismissed: { [suggestions[0]!.id]: suggestions[0]!.count } })).toEqual([]);

		const acceptedId = randomUUID();
		const acceptedSession = {
			...done1!,
			id: acceptedId,
			runId: acceptedId,
			revision: 0,
			createdAt: "2026-12-09T02:00:00.000Z",
			findings: [{ ...noise1, id: randomUUID(), runId: acceptedId }],
		};
		await store.save(acceptedSession);
		const accState = await service.interaction.read(acceptedId);
		await service.interaction.transition(acceptedId, acceptedSession.findings[0]!.id, {
			revision: accState.revision,
			runId: acceptedId,
			status: "accepted",
		});
		const fourth = await service.start({}, { profile: "standard", verify: true });
		await service.execute(fourth.id);
		const done4 = await store.get(fourth.id);
		expect(done4?.findings.map((entry) => entry.title)).toEqual(["Unused helper parameter", "Null dereference on user"]);
		await service.shutdown();
	});
});
