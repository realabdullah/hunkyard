import { ModelTargetSchema } from "@hunkyard/domain";
import { expect, test } from "vitest";
import { listModels, probeModelCapabilities, probeToolUse } from "./capabilities";

const saved = ModelTargetSchema.parse({ repository: "fixture", cloudConsent: false });

test("local model listing reaches only loopback runtimes", async () => {
	const urls: string[] = [];
	const transport = async (url: URL) => {
		urls.push(url.href);
		return url.pathname === "/api/tags"
			? { models: [{ name: "qwen2.5-coder:7b" }, { name: "llama3.2:3b" }] }
			: { data: [{ id: "local-b" }, { id: "local-a" }, { id: "local-a" }] };
	};
	expect(await listModels(saved, "ollama", "http://127.0.0.1:11434", transport)).toEqual(["llama3.2:3b", "qwen2.5-coder:7b"]);
	expect(await listModels(saved, "lm-studio", "http://127.0.0.1:1234/v1", transport)).toEqual(["local-a", "local-b"]);
	for (const endpoint of ["http://localhost:11434", "https://evil.test", "http://10.0.0.2:11434"])
		await expect(listModels(saved, "ollama", endpoint, transport)).rejects.toThrow(/loopback/);
	expect(urls).toEqual(["http://127.0.0.1:11434/api/tags", "http://127.0.0.1:1234/v1/models"]);
});

test("a hosted catalogue is requested only with consent for that exact destination", async () => {
	const requests: { url: string; key: string | undefined }[] = [];
	const transport = async (url: URL, _body: unknown, _signal: AbortSignal, key?: string) => {
		requests.push({ url: url.href, key });
		return { data: [{ id: "deepseek-pro" }, { id: "deepseek-flash" }] };
	};
	const secret = async () => "deepseek-key";
	const consented = ModelTargetSchema.parse({
		repository: "fixture",
		privacy: "cloud-allowed",
		cloudConsent: true,
		approvedHostedOrigins: ["https://api.deepseek.com"],
	});
	for (const base of [saved, { ...consented, privacy: "local-only" as const }, { ...consented, approvedHostedOrigins: ["https://openrouter.ai"] }])
		await expect(listModels(base, "deepseek", "https://api.deepseek.com", transport, secret)).rejects.toThrow();
	expect(requests).toEqual([]);
	expect(await listModels(consented, "deepseek", "https://api.deepseek.com", transport, secret)).toEqual(["deepseek-flash", "deepseek-pro"]);
	expect(requests).toEqual([{ url: "https://api.deepseek.com/models", key: "deepseek-key" }]);
});

test("single-call read_file probe upgrades capabilities toolUse to verified, failed, or untested", async () => {
	const ollama = ModelTargetSchema.parse({ repository: "fixture", cloudConsent: false, provider: "ollama", model: "qwen2.5-coder:7b" });
	const compatible = ModelTargetSchema.parse({
		repository: "fixture",
		cloudConsent: false,
		provider: "lm-studio",
		endpoint: "http://127.0.0.1:1234/v1",
		model: "local-coder",
	});

	const ollamaVerified = await probeModelCapabilities(ollama, {
		probeTools: true,
		transport: async (url, body) => {
			if (url.pathname === "/api/tags") return { models: [{ name: "qwen2.5-coder:7b" }] };
			const parsed = body as { tools?: unknown[] };
			if (parsed.tools?.length) {
				expect(parsed.tools).toHaveLength(1);
				return { message: { content: "", tool_calls: [{ function: { name: "read_file", arguments: { path: "probe.ts" } } }] } };
			}
			return { message: { content: '{"hunkyard_probe":"ok"}' } };
		},
	});
	expect(ollamaVerified).toMatchObject({ ready: true, structuredOutput: "verified", toolUse: "verified" });
	expect(ollamaVerified.limitation).not.toContain("Tools are untested");

	const compatVerified = await probeModelCapabilities(compatible, {
		probeTools: true,
		transport: async (url, body) => {
			if (url.pathname === "/v1/models") return { data: [{ id: "local-coder" }] };
			const parsed = body as { tools?: unknown[] };
			if (parsed.tools?.length) {
				return {
					choices: [
						{
							message: {
								content: null,
								tool_calls: [{ id: "call_1", type: "function", function: { name: "read_file", arguments: '{"path":"probe.ts"}' } }],
							},
						},
					],
				};
			}
			return { choices: [{ message: { content: '{"hunkyard_probe":"ok"}' } }] };
		},
	});
	expect(compatVerified).toMatchObject({ ready: true, structuredOutput: "verified", toolUse: "verified" });

	const plainTextFail = await probeModelCapabilities(compatible, {
		probeTools: true,
		transport: async (url, body) => {
			if (url.pathname === "/v1/models") return { data: [{ id: "local-coder" }] };
			const parsed = body as { tools?: unknown[] };
			if (parsed.tools?.length) return { choices: [{ message: { content: "I cannot call tools." } }] };
			return { choices: [{ message: { content: '{"hunkyard_probe":"ok"}' } }] };
		},
	});
	expect(plainTextFail).toMatchObject({ ready: true, structuredOutput: "verified", toolUse: "failed" });
	expect(plainTextFail.limitation).toContain("Tool probe failed");

	const errorFail = await probeModelCapabilities(ollama, {
		probeTools: true,
		transport: async (url, body) => {
			if (url.pathname === "/api/tags") return { models: [{ name: "qwen2.5-coder:7b" }] };
			const parsed = body as { tools?: unknown[] };
			if (parsed.tools?.length) throw new Error("Model endpoint returned HTTP 400.");
			return { message: { content: '{"hunkyard_probe":"ok"}' } };
		},
	});
	expect(errorFail.toolUse).toBe("failed");

	const cli = ModelTargetSchema.parse({
		repository: "fixture",
		cloudConsent: true,
		privacy: "cloud-allowed",
		provider: "codex",
		endpoint: "https://chatgpt.com",
		approvedHostedOrigins: ["https://chatgpt.com"],
		model: "gpt-5",
	});
	expect(await probeToolUse(cli, new AbortController().signal)).toBe("untested");
});
