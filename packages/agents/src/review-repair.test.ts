import { stagedFinding, withStagedChange } from "@hunkyard/testing";
import { expect, test } from "vitest";
import { createCorrectnessReviewer } from "./correctness-reviewer";

test("bounded repair accepts a valid response and invalid output fails without fabricated findings", async () => {
	await withStagedChange(async ({ snapshot, target }) => {
		let calls = 0;
		const reviewer = createCorrectnessReviewer({
			transport: async () => ({
				message: { content: ++calls === 1 ? "bad JSON" : JSON.stringify({ findings: [stagedFinding] }) },
			}),
		});
		const input = {
			snapshot,
			target,
			instructions: [],
			exclusions: [],
			signal: new AbortController().signal,
		};
		expect(await reviewer.review(input)).toEqual([stagedFinding]);
		expect(calls).toBe(2);
		calls = 0;
		const broken = createCorrectnessReviewer({
			transport: async () => {
				calls += 1;
				return { message: { content: JSON.stringify({ findings: [{ ...stagedFinding, line: 99 }] }) } };
			},
		});
		await expect(broken.review(input)).rejects.toThrow("after one repair");
		expect(calls).toBe(2);
	});
});

test("a failed repair names a generic rejection category without echoing model text", async () => {
	await withStagedChange(async ({ snapshot, target }) => {
		const input = {
			snapshot,
			target,
			instructions: [],
			exclusions: [],
			signal: new AbortController().signal,
		};
		const cases: [string, string][] = [
			["SECRET-MODEL-TEXT not json", "not valid findings JSON"],
			[JSON.stringify({ findings: [{ ...stagedFinding, line: 99 }] }), "outside the changed source"],
			[JSON.stringify({ findings: [{ ...stagedFinding, evidence: "SECRET-MODEL-TEXT" }] }), "not an exact excerpt"],
		];
		for (const [content, reason] of cases) {
			const reviewer = createCorrectnessReviewer({ transport: async () => ({ message: { content } }) });
			const error = await reviewer.review(input).catch((caught: Error) => caught);
			expect(error).toBeInstanceOf(Error);
			expect((error as Error).message).toContain(reason);
			expect((error as Error).message).not.toContain("SECRET-MODEL-TEXT");
		}
	});
});

test("citation repair receives the rejected finding and exact numbered source instead of repeating a blind review", async () => {
	await withStagedChange(async ({ snapshot, target }) => {
		let calls = 0;
		const rejected = { ...stagedFinding, evidence: "+export const value = 2;" };
		const reviewer = createCorrectnessReviewer({
			transport: async (_url, body) => {
				const messages = (body as { messages: { role: string; content: string }[] }).messages;
				calls += 1;
				if (calls === 1) {
					expect(messages[1]?.content).toContain("+1|export const value = 2;");
					return { message: { content: JSON.stringify({ findings: [rejected] }) } };
				}
				expect(messages.find((message) => message.role === "assistant")?.content).toBe(JSON.stringify({ findings: [rejected] }));
				expect(messages.at(-1)?.content).toContain("findings[0]");
				expect(messages.at(-1)?.content).toContain("export const value = 2;");
				return { message: { content: JSON.stringify({ findings: [stagedFinding] }) } };
			},
		});
		expect(
			await reviewer.review({
				snapshot,
				target,
				instructions: [],
				exclusions: [],
				signal: new AbortController().signal,
			}),
		).toEqual([stagedFinding]);
		expect(calls).toBe(2);
	});
});
