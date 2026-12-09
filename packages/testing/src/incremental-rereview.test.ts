import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createCorrectnessReviewer } from "@hunkyard/agents";
import { approveLearnedRule, loadReviewOptions, loadTarget, resolvePolicy } from "@hunkyard/context";
import { createReviewService } from "@hunkyard/core";
import { captureStaged } from "@hunkyard/git";
import { createSqliteSessionStore } from "@hunkyard/storage";
import { withUserConfig } from "@hunkyard/testing";
import { expect, test } from "vitest";

const baseLines = Array.from({ length: 40 }, (_, index) => `export const line${index + 1} = ${index + 1};`).join("\n");

test("incremental recaptured reruns skip unchanged files/hunks, carry forward findings with provenance, and skip LLM when zero hunks remain", async () => {
	await withUserConfig(async ({ root, git }) => {
		await writeFile(join(root, "a.ts"), `${baseLines}\n`);
		await writeFile(join(root, "b.ts"), "export const bBase = 1;\n");
		await git("add", "a.ts", "b.ts");
		await git("commit", "-m", "base");

		const run1A = baseLines.replace("line1 = 1;", "line1 = unsafeTop();").replace("line40 = 40;", "line40 = unsafeBottom();");
		await writeFile(join(root, "a.ts"), `${run1A}\n`);
		await writeFile(join(root, "b.ts"), "export const bChanged = unstableCall();\n");
		await git("add", "a.ts", "b.ts");

		const requests: { role: string; userPrompt: string }[] = [];
		let phase: "run1" | "run2" | "run3" = "run1";
		const store = createSqliteSessionStore(root);
		const service = createReviewService({
			root,
			store,
			captureStaged,
			resolvePolicy,
			loadTarget,
			loadReviewOptions,
			agent: createCorrectnessReviewer({
				transport: async (_url, body) => {
					const messages = (body as { messages: { content: string }[] }).messages;
					const userPrompt = messages[1]?.content ?? "";
					const role = messages.at(-1)?.content ?? "";
					requests.push({ role, userPrompt });
					if (role.includes("Independent verifier")) {
						const indices = phase === "run1" ? [0, 1, 2] : [0];
						return { message: { content: JSON.stringify({ accepted: indices }) } };
					}
					if (phase === "run1") {
						return {
							message: {
								content: JSON.stringify({
									findings: [
										{
											file: "a.ts",
											line: 1,
											side: "new",
											severity: "high",
											confidence: "high",
											title: "Top hunk issue",
											explanation: "unsafeTop can throw.",
											evidence: "export const line1 = unsafeTop();",
											recommendation: "Guard unsafeTop.",
										},
										{
											file: "a.ts",
											line: 40,
											side: "new",
											severity: "medium",
											confidence: "medium",
											title: "Bottom hunk issue",
											explanation: "unsafeBottom is unvalidated.",
											evidence: "export const line40 = unsafeBottom();",
											recommendation: "Validate unsafeBottom.",
										},
										{
											file: "b.ts",
											line: 1,
											side: "new",
											severity: "low",
											confidence: "medium",
											title: "Unstable helper in b",
											explanation: "unstableCall may return null.",
											evidence: "export const bChanged = unstableCall();",
											recommendation: "Check for null.",
										},
									],
								}),
							},
						};
					}
					return {
						message: {
							content: JSON.stringify({
								findings: [
									{
										file: "a.ts",
										line: 40,
										side: "new",
										severity: "high",
										confidence: "high",
										title: "New bottom hunk issue",
										explanation: "riskyBottom leaks state.",
										evidence: "export const line40 = riskyBottom();",
										recommendation: "Isolate riskyBottom.",
									},
								],
							}),
						},
					};
				},
			}),
		});

		const session = await service.start({}, { profile: "standard", verify: true });
		await service.execute(session.id);
		const run1 = await service.get(session.id);
		expect(run1?.findings).toHaveLength(3);
		const bFinding = run1!.findings.find((entry) => entry.file === "b.ts")!;
		const interaction1 = await service.interaction.read(session.id);
		await service.interaction.transition(session.id, bFinding.id, {
			revision: interaction1.revision,
			runId: run1!.runId!,
			status: "dismissed",
			reason: "accepted-risk",
		});

		// Edit only hunk 2 (line 40) of a.ts; hunk 1 (line 1) and b.ts stay untouched.
		phase = "run2";
		requests.length = 0;
		const run2A = baseLines.replace("line1 = 1;", "line1 = unsafeTop();").replace("line40 = 40;", "line40 = riskyBottom();");
		await writeFile(join(root, "a.ts"), `${run2A}\n`);
		await git("add", "a.ts");

		const queued2 = await service.rerun(session.id, run1!.revision, { recapture: true });
		expect(queued2).not.toBeNull();
		await service.execute(session.id);

		const run2 = await store.get(session.id);
		expect(run2?.status).toBe("completed");
		expect(run2?.incremental).toEqual({ carriedCount: 2, skippedFiles: ["b.ts"] });
		expect(run2?.findings.map((entry) => entry.title).sort()).toEqual(["New bottom hunk issue", "Top hunk issue", "Unstable helper in b"]);
		const carriedB = run2!.findings.find((entry) => entry.file === "b.ts")!;
		expect(carriedB.carriedFrom).toMatchObject({ runId: run1!.runId, findingId: bFinding.id, snapshotId: run1!.snapshot.id });
		expect(carriedB.runId).toBe(run2!.runId);
		expect(carriedB.snapshotId).toBe(run2!.snapshot.id);

		expect(requests.length).toBeGreaterThan(0);
		for (const req of requests) {
			expect(req.userPrompt).not.toContain("b.ts");
			expect(req.userPrompt).not.toContain("unsafeTop");
			expect(req.userPrompt).toContain("+40|export const line40 = riskyBottom();");
		}
		const verifierReq = requests.find((req) => req.role.includes("Independent verifier"));
		expect(verifierReq?.role).toContain("New bottom hunk issue");
		expect(verifierReq?.role).not.toContain("Top hunk issue");
		expect(verifierReq?.role).not.toContain("Unstable helper in b");

		const afterRun2 = await service.interaction.read(session.id);
		expect(afterRun2.comparisons.filter((entry) => entry.runId === run2!.runId && entry.outcome === "matched")).toHaveLength(2);
		expect(afterRun2.comparisons.filter((entry) => entry.runId === run2!.runId && entry.outcome === "stale")).toHaveLength(1);
		expect(afterRun2.transitions.some((entry) => entry.runId === run2!.runId && entry.findingId === carriedB.id && entry.to === "dismissed")).toBe(
			true,
		);

		phase = "run3";
		requests.length = 0;
		await writeFile(join(root, "a.ts"), `${baseLines}\n`);
		await git("add", "a.ts");
		await service.rerun(session.id, run2!.revision, { recapture: true });
		await service.execute(session.id);
		const run3 = await store.get(session.id);
		expect(requests).toHaveLength(0);
		expect(run3?.findings.map((entry) => entry.title)).toEqual(["Unstable helper in b"]);
		expect(run3?.incremental).toEqual({ carriedCount: 1, skippedFiles: ["b.ts"] });

		await approveLearnedRule(root, { id: "new-rule", text: "Check b.ts carefully." });
		requests.length = 0;
		await writeFile(join(root, "c.ts"), "export const c = 1;\n");
		await git("add", "c.ts");
		await service.rerun(session.id, run3!.revision, { recapture: true });
		await service.execute(session.id);
		expect(requests.some((req) => req.userPrompt.includes("b.ts"))).toBe(true);

		await service.shutdown();
	});
});
