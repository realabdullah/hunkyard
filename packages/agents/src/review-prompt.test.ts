import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { captureStaged } from "@hunkyard/git";
import { withStagedChange } from "@hunkyard/testing";
import { expect, test } from "vitest";
import { createCorrectnessReviewer } from "./correctness-reviewer";

test("project exclusions and redaction apply before hosted request construction, including binary metadata", async () => {
	await withStagedChange(async ({ root, git, snapshot, target }) => {
		await writeFile(join(root, "private.dat"), Buffer.from([0, 1, 255]));
		await git("add", "private.dat");
		const withBinary = await captureStaged(root);
		let outbound = "";
		const previous = process.env.OPENAI_API_KEY;
		process.env.OPENAI_API_KEY = "synthetic-test-key";
		try {
			const key = ["sk-", "x".repeat(20)].join("");
			const reviewer = createCorrectnessReviewer({
				transport: async (_url, body) => {
					outbound = JSON.stringify(body);
					return { choices: [{ message: { content: '{"findings":[]}' } }] };
				},
			});
			await reviewer.review({
				snapshot: withBinary,
				instructions: [`api_key="${key}"`],
				exclusions: ["private.dat"],
				target: {
					...target,
					provider: "openai",
					endpoint: "https://api.openai.com",
					privacy: "cloud-allowed",
					cloudConsent: true,
					approvedHostedOrigins: ["https://api.openai.com"],
				},
				signal: new AbortController().signal,
			});
			expect(outbound).not.toContain("private.dat");
			expect(outbound).not.toContain(key);
			expect(outbound).toContain("[REDACTED]");
			expect(outbound).toContain("value = 2");
			expect(snapshot.sources.length).toBeGreaterThan(0);
		} finally {
			if (previous === undefined) delete process.env.OPENAI_API_KEY;
			else process.env.OPENAI_API_KEY = previous;
		}
	});
});
