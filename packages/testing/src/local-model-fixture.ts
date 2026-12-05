import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { updateConfig } from "@hunkyard/context";
import { createGitFixture } from "./git-fixture";

export const createLocalModelFixture = async () => {
	const fixture = await createGitFixture();
	const config = await mkdtemp(join(tmpdir(), "hunkyard-local-model-"));
	const previous = process.env.HUNKYARD_USER_CONFIG;
	process.env.HUNKYARD_USER_CONFIG = join(config, "config.json");
	await writeFile(join(fixture.root, "example.ts"), "export const value = 2;\n");
	await fixture.git("add", "example.ts");
	let seen: (() => void) | undefined;
	const model = createServer(async (request, response) => {
		const chunks: Buffer[] = [];
		for await (const chunk of request) chunks.push(Buffer.from(chunk));
		const input = chunks.length ? (JSON.parse(Buffer.concat(chunks).toString()) as { model: string }) : null;
		if (input?.model === "slow") {
			seen?.();
			return;
		}
		response.setHeader("Content-Type", "application/json");
		response.end(JSON.stringify(request.url === "/api/tags" ? { models: [{ name: "fixture" }] } : { message: { content: '{"findings":[]}' } }));
	});
	await new Promise<void>((resolve) => model.listen(0, "127.0.0.1", resolve));
	const address = model.address();
	if (!address || typeof address === "string") throw new Error("Missing fixture model");
	await updateConfig(fixture.root, {
		model: {
			provider: "ollama",
			endpoint: `http://127.0.0.1:${address.port}`,
			model: "fixture",
			privacy: "local-only",
			timeoutMs: 30000,
		},
	});
	return {
		...fixture,
		model,
		configFile: process.env.HUNKYARD_USER_CONFIG,
		onRequest: (callback: () => void) => {
			seen = callback;
		},
		dispose: async () => {
			model.closeAllConnections();
			await new Promise<void>((resolve) => model.close(() => resolve()));
			if (previous === undefined) delete process.env.HUNKYARD_USER_CONFIG;
			else process.env.HUNKYARD_USER_CONFIG = previous;
			await fixture.dispose();
			await rm(config, { recursive: true, force: true });
		},
	};
};
