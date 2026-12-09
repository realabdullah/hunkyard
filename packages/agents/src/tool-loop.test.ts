import type { SnapshotToolExecutor, ToolCallRecord } from "@hunkyard/domain";
import { stagedFinding, withStagedChange } from "@hunkyard/testing";
import { expect, test } from "vitest";
import { createCorrectnessReviewer } from "./correctness-reviewer";
import { reviewMessages } from "./review-prompt";

test("shared prompt prefix is byte-identical across specialists and verifier", () => {
	const prompt = "Frozen staged diff:\n+1|const x = 1;";
	const correctness = reviewMessages({ agentId: "correctness", prompt, hasTools: true });
	const security = reviewMessages({ agentId: "security", prompt, hasTools: true });
	const verifier = reviewMessages({ agentId: "verifier", prompt, candidates: [], hasTools: true });
	expect(correctness[0]).toEqual(security[0]);
	expect(correctness[0]).toEqual(verifier[0]);
	expect(correctness[1]).toEqual(security[1]);
	expect(correctness[1]).toEqual(verifier[1]);
	expect(correctness[2]?.content).toContain("Correctness reviewer");
	expect(security[2]?.content).toContain("Security reviewer");
	expect(verifier[2]?.content).toContain("Independent verifier");
});

test("API reviewer executes read-only tool calls, records provenance, and returns validated findings", async () => {
	await withStagedChange(async ({ snapshot, target }) => {
		const recorded: ToolCallRecord[] = [];
		const tools: SnapshotToolExecutor = {
			call: async (name, args) => `${name}(${String(args.path ?? args.symbol ?? "")}) => ok`,
		};
		let calls = 0;
		const reviewer = createCorrectnessReviewer({
			transport: async (_url, body) => {
				calls += 1;
				const parsed = body as { tools?: unknown[]; messages: { role: string; content: string }[] };
				if (calls === 1) {
					expect(parsed.tools).toHaveLength(5);
					return {
						choices: [
							{
								message: {
									content: null,
									tool_calls: [{ id: "call_1", type: "function", function: { name: "read_file", arguments: '{"path":"sample.ts"}' } }],
								},
								finish_reason: "tool_calls",
							},
						],
					};
				}
				expect(parsed.messages.some((message) => message.role === "tool" && message.content.includes("read_file(sample.ts)"))).toBe(true);
				return {
					choices: [{ message: { content: JSON.stringify({ findings: [stagedFinding] }) }, finish_reason: "stop" }],
				};
			},
		});
		const findings = await reviewer.review({
			snapshot,
			instructions: [],
			exclusions: [],
			target: { ...target, provider: "compatible", endpoint: "http://127.0.0.1:11434" },
			tools,
			onToolCall: (record) => recorded.push(record),
			signal: new AbortController().signal,
		});
		expect(calls).toBe(2);
		expect(findings).toHaveLength(1);
		expect(recorded).toHaveLength(1);
		expect(recorded[0]).toMatchObject({ tool: "read_file", args: { path: "sample.ts" }, ok: true });
	});
});

test("local provider falling back from unsupported tools uses 2-pass voting and keeps only corroborated findings", async () => {
	await withStagedChange(async ({ snapshot, target }) => {
		const tools: SnapshotToolExecutor = { call: async () => "ok" };
		let calls = 0;
		const corroborated = stagedFinding;
		const noisy = {
			...stagedFinding,
			title: "Speculative noise only in pass one",
			explanation: "Completely unrelated transient nitpick.",
			recommendation: "Ignore this.",
		};
		const reviewer = createCorrectnessReviewer({
			transport: async (_url, body) => {
				calls += 1;
				const parsed = body as { tools?: unknown[] };
				if (parsed.tools?.length) throw new Error("Model endpoint returned HTTP 400.");
				if (calls === 2) return { message: { content: JSON.stringify({ findings: [corroborated, noisy] }) } };
				return { message: { content: JSON.stringify({ findings: [corroborated] }) } };
			},
		});
		const findings = await reviewer.review({
			snapshot,
			instructions: [],
			exclusions: [],
			target,
			tools,
			signal: new AbortController().signal,
		});
		expect(calls).toBe(3);
		expect(findings).toHaveLength(1);
		expect(findings[0]?.title).toBe(corroborated.title);
	});
});

test("verifier accepts candidate indices and rejects out-of-range indices", async () => {
	await withStagedChange(async ({ snapshot, target }) => {
		const candidate = stagedFinding;
		const accepting = createCorrectnessReviewer({
			transport: async () => ({ message: { content: JSON.stringify({ accepted: [0] }) } }),
		});
		const kept = await accepting.review({
			snapshot,
			instructions: [],
			exclusions: [],
			target,
			agentId: "verifier",
			candidates: [candidate],
			signal: new AbortController().signal,
		});
		expect(kept).toEqual([candidate]);

		const invalid = createCorrectnessReviewer({
			transport: async () => ({ message: { content: JSON.stringify({ accepted: [99] }) } }),
		});
		await expect(
			invalid.review({
				snapshot,
				instructions: [],
				exclusions: [],
				target,
				agentId: "verifier",
				candidates: [candidate],
				signal: new AbortController().signal,
			}),
		).rejects.toThrow(/failed validation/);
	});
});
