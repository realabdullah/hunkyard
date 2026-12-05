import { createServer } from "node:http";
import { expect, test } from "vitest";
import { createLocalEmbedder } from "./embeddings";

test("local embedding gateway blocks remote/redirected egress and malformed vectors, with no fallback", async () => {
	let calls = 0;
	for (const endpoint of ["https://evil.test", "http://localhost:11434", "http://127.0.0.1:11434?redirect=1"])
		expect(() => createLocalEmbedder({ model: "fixture", provider: "ollama", endpoint, granted: true })).toThrow();
	expect(() =>
		createLocalEmbedder({
			model: "fixture:cloud",
			provider: "ollama",
			endpoint: "http://127.0.0.1:11434",
			granted: true,
		}),
	).toThrow();
	expect(() =>
		createLocalEmbedder({
			model: "fixture",
			provider: "ollama",
			endpoint: "http://127.0.0.1:11434",
			granted: false,
		}),
	).toThrow();
	for (const embeddings of [[], [[0, 0]], [[1, 2], [1]], [[Number.NaN, 1]]]) {
		const embedder = createLocalEmbedder({ model: "fixture", endpoint: "http://127.0.0.1:11434", provider: "ollama", granted: true }, async () => {
			calls++;
			return { embeddings };
		});
		await expect(embedder.embed(embeddings.length === 2 ? ["first", "second"] : ["input"])).rejects.toThrow();
	}
	expect(calls).toBe(4);
	const compatible = createLocalEmbedder(
		{
			model: "fixture",
			provider: "compatible",
			endpoint: "http://127.0.0.1:1234/v1",
			granted: true,
		},
		async (url) => {
			expect(url.pathname).toBe("/v1/embeddings");
			return { data: [{ index: 0, embedding: [3, 4] }] };
		},
	);
	await expect(compatible.embed(["input"])).resolves.toEqual([[0.6, 0.8]]);
	const reordered = createLocalEmbedder(
		{
			model: "fixture",
			provider: "compatible",
			endpoint: "http://127.0.0.1:1234/v1",
			granted: true,
		},
		async () => ({ data: [{ index: 1, embedding: [1, 0] }] }),
	);
	await expect(reordered.embed(["input"])).rejects.toThrow(/ordering/);
	const server = createServer((_req, response) => {
		response.writeHead(302, { location: "https://evil.test" });
		response.end();
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	try {
		const address = server.address();
		if (!address || typeof address === "string") throw new Error("Missing loopback address");
		const embedder = createLocalEmbedder({
			model: "fixture",
			provider: "ollama",
			endpoint: `http://127.0.0.1:${address.port}`,
			granted: true,
		});
		await expect(embedder.embed(["input"])).rejects.toThrow(/302/);
	} finally {
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
});
