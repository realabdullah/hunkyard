import type { ModelTarget } from "@hunkyard/domain";
import { describe, expect, it } from "vitest";
import { destinationsOf, privacyOf } from "./destinations";

const local: ModelTarget = {
	provider: "ollama",
	endpoint: "http://127.0.0.1:11434",
	model: "qwen3-coder",
	privacy: "local-only",
	timeoutMs: 1000,
	maxTokens: 1000,
	cloudConsent: false,
	repository: "/repo",
};
const hosted: ModelTarget = { ...local, provider: "openai", endpoint: "https://api.openai.com/v1", model: "gpt-5" };

describe("destinationsOf", () => {
	it("names each destination once with every reviewer that sends code there", () => {
		const destinations = destinationsOf([
			{ id: "correctness", target: local },
			{ id: "security", target: local },
			{ id: "verifier", target: hosted },
		]);
		expect(destinations).toHaveLength(2);
		expect(destinations[0]).toMatchObject({ provider: "Ollama", host: "127.0.0.1:11434", reach: "local", reviewers: ["correctness", "security"] });
	});

	it("marks a hosted reviewer as refused unless cloud use is allowed and consented", () => {
		expect(destinationsOf([{ id: "security", target: hosted }])[0]?.reach).toBe("needs-consent");
		expect(destinationsOf([{ id: "security", target: { ...hosted, privacy: "cloud-allowed" } }])[0]?.reach).toBe("needs-consent");
		expect(destinationsOf([{ id: "security", target: { ...hosted, privacy: "cloud-allowed", cloudConsent: true } }])[0]?.reach).toBe("leaves");
	});

	it("says a CLI reviewer leaves through its own login", () => {
		const cli: ModelTarget = { ...hosted, provider: "codex", privacy: "cloud-allowed", cloudConsent: true };
		expect(destinationsOf([{ id: "correctness", target: cli }])[0]?.reach).toBe("cli");
	});
});

describe("privacyOf", () => {
	it("is local only when every destination stays on the machine", () => {
		expect(privacyOf(destinationsOf([{ id: "correctness", target: local }]))).toBe("local");
	});

	it("lets a refused destination win over one that leaves", () => {
		const allowed: ModelTarget = { ...hosted, privacy: "cloud-allowed", cloudConsent: true };
		const mixed = destinationsOf([
			{ id: "correctness", target: allowed },
			{ id: "security", target: hosted },
		]);
		expect(privacyOf(mixed)).toBe("needs-consent");
		expect(privacyOf(destinationsOf([{ id: "correctness", target: allowed }]))).toBe("leaves");
	});
});
