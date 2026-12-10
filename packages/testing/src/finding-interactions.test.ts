import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createSqliteSessionStore } from "@hunkyard/storage";
import { expect, test } from "vitest";
import { createInteractionFixture } from "./interaction-fixture";

test("thread, citation, reaction and status history survive reopen and retain frozen evidence", async () => {
	const f = await createInteractionFixture();
	try {
		const runId = f.session.runId ?? f.session.id;
		let state = await f.service.interaction.message(f.session.id, {
			revision: 0,
			runId,
			findingId: f.finding.id,
			text: "Why?",
			kind: "question",
			citations: [{ runId, snapshotId: f.session.snapshot.id, findingId: f.finding.id }],
		});
		expect(state.messages.map((entry) => entry.actor)).toEqual(["user", "assistant"]);
		const answer = state.messages[1];
		if (!answer) throw new Error("Missing answer");
		state = await f.service.interaction.react(f.session.id, answer.id, {
			revision: state.revision,
			reaction: "helpful",
		});
		await expect(
			f.service.interaction.transition(f.session.id, f.finding.id, {
				revision: 0,
				runId,
				status: "fixed",
			}),
		).rejects.toThrow("revision conflict");
		await expect(
			f.service.interaction.transition(f.session.id, f.finding.id, {
				revision: state.revision,
				runId,
				status: "dismissed",
			}),
		).rejects.toThrow("reason");
		state = await f.service.interaction.transition(f.session.id, f.finding.id, {
			revision: state.revision,
			runId,
			status: "fixed",
			note: "User asserted fix",
		});
		await expect(
			f.service.interaction.message(f.session.id, {
				revision: state.revision,
				runId,
				text: "wrong parent",
				parentId: answer.id,
			}),
		).rejects.toThrow("same thread");
		expect(await createSqliteSessionStore(f.root).interaction(f.session.id)).toEqual(state);
		expect((await f.store.runs(f.session.id))[0]?.findings[0]).toEqual(f.finding);
		await f.service.rerun(f.session.id, f.session.revision);
		await f.service.execute(f.session.id);
		const reconciled = await f.service.interaction.read(f.session.id);
		expect(reconciled.comparisons[0]?.outcome).toBe("reintroduced");
		expect(reconciled.transitions.at(-1)?.to).toBe("reintroduced");
		expect(reconciled.messages).toEqual(state.messages);
		await expect(
			f.service.interaction.message(f.session.id, {
				revision: reconciled.revision,
				runId,
				text: "bad citation",
				citations: [{ runId, snapshotId: crypto.randomUUID(), findingId: f.finding.id }],
			}),
		).rejects.toThrow("retained evidence");
	} finally {
		await f.dispose();
	}
});

test("rule consent changes only future frozen inputs and targeted recapture never marks omitted defects fixed", async () => {
	const f = await createInteractionFixture(true);
	try {
		const runId = f.session.runId ?? f.session.id;
		expect(f.session.findings).toHaveLength(2);
		let state = await f.service.interaction.read(f.session.id);
		for (const finding of f.session.findings)
			state = await f.service.interaction.transition(f.session.id, finding.id, {
				revision: state.revision,
				runId,
				status: "dismissed",
				reason: "preference",
			});
		state = await f.service.interaction.suggestRule(f.session.id, state.revision);
		expect(state.rules[0]?.status).toBe("suggested");
		const ruleId = state.rules[0]?.id;
		if (!ruleId) throw new Error("Missing rule");
		await expect(
			f.service.interaction.decideRule(f.session.id, ruleId, {
				revision: state.revision,
				decision: "accepted",
				consent: false,
			}),
		).rejects.toThrow();
		await f.service.interaction.decideRule(f.session.id, ruleId, {
			revision: state.revision,
			decision: "accepted",
			consent: true,
		});
		const rerun = await f.service.rerun(f.session.id, f.session.revision, { recapture: true, paths: ["example.ts"] });
		expect(rerun?.snapshot.capture?.paths).toEqual(["example.ts"]);
		expect(rerun?.instructions.join("\n")).toContain("User-approved session rules");
		await f.service.execute(f.session.id);
		expect((await f.store.runs(f.session.id))[0]?.policy).toEqual(f.session.policy);
		expect((await f.service.interaction.read(f.session.id)).comparisons.every((entry) => entry.outcome === "matched")).toBe(true);
		f.omitFindings();
		const latest = await f.service.get(f.session.id);
		if (!latest) throw new Error("Missing latest run");
		await f.service.rerun(f.session.id, latest.revision, { recapture: true, paths: ["example.ts"] });
		await f.service.execute(f.session.id);
		const afterOmission = await f.service.interaction.read(f.session.id);
		expect(afterOmission.comparisons.slice(-2).map((entry) => entry.outcome)).toEqual(["stale", "stale"]);
		expect(afterOmission.transitions.some((entry) => entry.actor === "system" && entry.to === "fixed")).toBe(false);
		await expect(
			f.service.interaction.propose(f.session.id, {
				revision: (await f.service.interaction.read(f.session.id)).revision,
				runId,
				file: ".hunkyard/config.json",
				replacement: "{}",
			}),
		).rejects.toThrow();
	} finally {
		await f.dispose();
	}
});

test("model drafting persists provenance and proposes without approval or source writes", async () => {
	const f = await createInteractionFixture(true);
	try {
		const before = await readFile(join(f.root, "example.ts"), "utf8");
		const state = await f.service.interaction.draftPatch(f.session.id, {
			revision: 0,
			runId: f.session.runId,
			file: "example.ts",
			model: "chosen-model",
			findingId: f.session.findings[1]!.id,
		});
		expect(state.messages.at(-1)?.actor).toBe("assistant");
		expect(state.messages.at(-1)?.snapshotId).toBe(f.session.snapshot.id);
		expect(state.patches[0]?.status).toBe("proposed");
		expect(state.patches[0]?.findingId).toBe(f.session.findings[1]?.id);
		await expect(
			f.service.interaction.draftPatch(f.session.id, {
				revision: state.revision,
				runId: f.session.runId,
				file: "example.ts",
				findingId: crypto.randomUUID(),
			}),
		).rejects.toThrow("Finding does not belong");
		expect(state.patches[0]?.approvalToken).toBeUndefined();
		expect(await readFile(join(f.root, "example.ts"), "utf8")).toBe(before);
	} finally {
		await f.dispose();
	}
});

test("model drafting handles files larger than the 8000-character message limit", async () => {
	const f = await createInteractionFixture();
	try {
		const largeSource = `export const value = 2;\n${"// padding line for large file regression test\n".repeat(200)}`;
		expect(largeSource.length).toBeGreaterThan(8000);
		await writeFile(join(f.root, "example.ts"), largeSource);
		await f.git("add", "example.ts");
		const next = await f.service.rerun(f.session.id, f.session.revision, { recapture: true });
		if (!next) throw new Error("Missing rerun");
		await f.service.execute(next.id);
		const latest = await f.service.get(next.id);
		if (!latest?.findings[0]) throw new Error("Missing recaptured finding");
		const state = await f.service.interaction.draftPatch(latest.id, {
			revision: (await f.service.interaction.read(latest.id)).revision,
			runId: latest.runId,
			file: "example.ts",
			findingId: latest.findings[0].id,
		});
		expect(state.patches.at(-1)?.status).toBe("proposed");
		expect(state.messages.at(-1)?.text).toBe("Drafted a suggested fix for example.ts.");
	} finally {
		await f.dispose();
	}
});
