import { PassThrough } from "node:stream";
import type { Orchestration } from "@hunkyard/domain";
import { describe, expect, it } from "vitest";
import { stripAnsi } from "./ansi";
import { createProgressReporter } from "./progress";

const createCaptureStream = (columns = 80, isTTY = true) => {
	const stream = new PassThrough() as PassThrough & { isTTY?: boolean; columns?: number };
	stream.isTTY = isTTY;
	stream.columns = columns;
	let output = "";
	stream.on("data", (chunk) => {
		output += String(chunk);
	});
	return { stream, read: () => output };
};

describe("single-line TTY specialist progress", () => {
	it("is silent when not a TTY or disabled", () => {
		const nonTty = createCaptureStream(80, false);
		const reporter = createProgressReporter({ agents: ["correctness", "security"], stream: nonTty.stream, tickMs: 0 });
		reporter.update({ message: "correctness: request (attempt 1)" });
		reporter.stop();
		expect(nonTty.read()).toBe("");
	});

	it("renders single-line specialist statuses, truncates to terminal width, and clears on stop", () => {
		const { stream, read } = createCaptureStream(64, true);
		let clock = 1000;
		const reporter = createProgressReporter({
			agents: ["correctness", "security", "verifier"],
			stream,
			env: { NO_COLOR: "1" },
			now: () => clock,
			tickMs: 0,
		});

		const orchestration: Orchestration = {
			reservedTokens: 0,
			estimatedCostUsd: 0,
			reportedInputTokens: 0,
			reportedOutputTokens: 0,
			usageComplete: true,
			costComplete: true,
			agents: [
				{ id: "correctness", status: "completed", attempts: 1, findings: [] },
				{ id: "security", status: "running", attempts: 1, findings: [] },
				{ id: "verifier", status: "queued", attempts: 0, findings: [] },
			],
		};
		clock = 4000;
		reporter.update({ message: "security: request (attempt 1)", orchestration });
		reporter.stop();

		const updates = read()
			.split("\r\x1b[2K")
			.filter(Boolean)
			.map((line) => stripAnsi(line));
		expect(updates.length).toBeGreaterThanOrEqual(2);
		for (const line of updates) {
			expect(line.includes("\n")).toBe(false);
			expect(line.length).toBeLessThanOrEqual(63);
		}
		const latest = updates.at(-1)!;
		expect(latest).toContain("✓ correctness");
		expect(latest).toContain("● security (request)");
		expect(read().endsWith("\r\x1b[2K")).toBe(true);
	});
});
