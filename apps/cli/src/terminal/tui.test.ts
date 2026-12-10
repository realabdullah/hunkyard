import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { createReviewService, effectiveStatus } from "@hunkyard/core";
import type { ModelTarget } from "@hunkyard/domain";
import { captureSnapshot, captureStaged } from "@hunkyard/git";
import { createSqliteSessionStore } from "@hunkyard/storage";
import { createGitFixture } from "@hunkyard/testing";
import { describe, expect, it } from "vitest";
import { stripAnsi } from "./ansi";
import { runTui, type TuiInputStream, type TuiOutputStream } from "./tui";

const createTtyStreams = (isTTY = true) => {
	const rawCalls: boolean[] = [];
	let paused = false;
	const input = new PassThrough() as PassThrough & TuiInputStream;
	input.isTTY = isTTY;
	input.isRaw = false;
	input.setRawMode = (mode: boolean) => {
		rawCalls.push(mode);
		input.isRaw = mode;
	};
	const basePause = input.pause.bind(input);
	input.pause = () => {
		paused = true;
		return basePause();
	};

	const output = new PassThrough() as PassThrough & TuiOutputStream;
	output.isTTY = isTTY;
	output.columns = 90;
	output.rows = 28;
	let written = "";
	output.on("data", (chunk) => {
		written += String(chunk);
	});

	return {
		input,
		output,
		rawCalls,
		isPaused: () => paused,
		read: () => written,
	};
};

const createSeededService = async () => {
	const fixture = await createGitFixture();
	await writeFile(
		join(fixture.root, "auth.ts"),
		"export const key = 'sk-source1234567890abcd';\nexport const eq = (a: string, b: string) => a == b;\n",
	);
	await fixture.git("add", "auth.ts");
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
	const store = createSqliteSessionStore(fixture.root);
	const service = createReviewService({
		root: fixture.root,
		store,
		captureStaged,
		capture: captureSnapshot,
		loadTarget: async () => target,
		resolvePolicy: async () => ({ version: 1, hash: policyHash, instructions: [], sources: [], exclusions: [] }),
		agent: {
			review: async () => [
				{
					file: "auth.ts",
					line: 1,
					side: "new",
					severity: "critical",
					title: "Hardcoded key",
					explanation: "Do not store API keys in source.",
					evidence: "export const key = 'sk-source1234567890abcd';",
					recommendation: "Move secret to environment config.",
				},
				{
					file: "auth.ts",
					line: 2,
					side: "new",
					severity: "medium",
					title: "Loose equality",
					explanation: "Uses == instead of ===.",
					evidence: "export const eq = (a: string, b: string) => a == b;",
					recommendation: "Use strict equality ===.",
				},
			],
		},
	});
	const started = await service.start();
	await service.execute(started.id);
	const session = await service.get(started.id);
	if (!session) throw new Error("Missing seeded session.");
	const interaction = await service.interaction.read(session.id);
	return { fixture, store, service, session, interaction };
};

describe("interactive terminal triage loop", () => {
	it("falls back to inline output when non-TTY without enabling raw mode", async () => {
		const { fixture, service, session, interaction } = await createSeededService();
		try {
			const streams = createTtyStreams(false);
			const result = await runTui({
				session,
				interaction,
				service,
				input: streams.input,
				output: streams.output,
				isTTY: false,
				attachSignals: false,
			});
			expect(result.action).toBe("quit");
			expect(streams.rawCalls).toEqual([]);
			const text = stripAnsi(streams.read());
			expect(text).toContain("Hardcoded key");
			expect(text).toContain("Loose equality");
		} finally {
			await fixture.dispose();
		}
	});

	it("persists accept, dismiss with reason, undo/reopen, two-step re-decision, and restores raw mode on quit", async () => {
		const { fixture, store, service, session, interaction } = await createSeededService();
		try {
			const streams = createTtyStreams(true);
			const copied: string[] = [];
			const promise = runTui({
				session,
				interaction,
				service,
				input: streams.input,
				output: streams.output,
				env: { NO_COLOR: "1" },
				attachSignals: false,
				clipboardCopy: async (text) => {
					copied.push(text);
					return true;
				},
			});

			// Finding 0: accept ('a') -> auto-advances to Finding 1; Finding 1: dismiss ('d') then cancel (Esc) then dismiss ('d2').
			streams.input.write("a");
			streams.input.write("d\x1b");
			streams.input.write("d2");
			// Undo Finding 1 dismissal ('u'), then move up ('k') and down ('j') with arrows, then open handoff ('h') and print ('\r').
			streams.input.write("u\x1b[A\x1b[B");
			// Re-dismiss Finding 1 ('d4') then re-accept it directly ('a') to verify settled -> open -> accepted transition.
			streams.input.write("d4a");
			// Preview handoff ('h') then print & exit ('\r').
			streams.input.write("h\r");

			const result = await promise;
			expect(result.action).toBe("handoff-print");
			expect(result.handoffPrompt).toContain("Move secret to environment config.");
			expect(result.handoffPrompt).toContain("Use strict equality ===.");
			expect(result.handoffPrompt).not.toContain("sk-source1234567890abcd");
			expect(copied).toEqual([result.handoffPrompt]);

			const persisted = await store.interaction(session.id);
			const runId = session.runId ?? session.id;
			expect(effectiveStatus(persisted, runId, session.findings[0]!)).toBe("accepted");
			expect(effectiveStatus(persisted, runId, session.findings[1]!)).toBe("accepted");
			expect(streams.rawCalls).toEqual([true, false]);
			expect(streams.isPaused()).toBe(true);
			expect(streams.read()).toContain("\x1b[?25h\x1b[?1049l");
		} finally {
			await fixture.dispose();
		}
	});

	it("supports browser open ('o'), reopening pre-settled findings with 'u', and restoring terminal on SIGINT", async () => {
		const { fixture, store, service, session, interaction } = await createSeededService();
		try {
			const runId = session.runId ?? session.id;
			const seeded = await service.interaction.transition(session.id, session.findings[0]!.id, {
				revision: interaction.revision,
				runId,
				status: "dismissed",
				reason: "false-positive",
			});

			const openStreams = createTtyStreams(true);
			const openPromise = runTui({
				session,
				interaction: seeded,
				service,
				input: openStreams.input,
				output: openStreams.output,
				env: { NO_COLOR: "1" },
				attachSignals: false,
			});
			// Undo with empty stack reopens the pre-dismissed finding, then 'o' requests browser launch.
			openStreams.input.write("uo");
			const openResult = await openPromise;
			expect(openResult.action).toBe("open");
			const afterReopen = await store.interaction(session.id);
			expect(effectiveStatus(afterReopen, runId, session.findings[0]!)).toBe("open");
			expect(openStreams.rawCalls).toEqual([true, false]);

			// Ctrl+C restores raw mode cleanly and marks interrupted, and signal listeners are always removed.
			const sigStreams = createTtyStreams(true);
			const sigintBefore = process.listenerCount("SIGINT");
			const sigtermBefore = process.listenerCount("SIGTERM");
			const sigPromise = runTui({
				session,
				interaction: afterReopen,
				service,
				input: sigStreams.input,
				output: sigStreams.output,
				attachSignals: true,
			});
			expect(process.listenerCount("SIGINT")).toBe(sigintBefore + 1);
			expect(process.listenerCount("SIGTERM")).toBe(sigtermBefore + 1);
			sigStreams.input.write("\x03");
			const sigResult = await sigPromise;
			expect(sigResult.action).toBe("quit");
			expect(sigResult.interrupted).toBe(true);
			expect(sigStreams.rawCalls).toEqual([true, false]);
			expect(sigStreams.read()).toContain("\x1b[?25h\x1b[?1049l");
			expect(process.listenerCount("SIGINT")).toBe(sigintBefore);
			expect(process.listenerCount("SIGTERM")).toBe(sigtermBefore);
		} finally {
			await fixture.dispose();
		}
	});
});
