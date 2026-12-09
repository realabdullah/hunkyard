import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withSharedPolicy } from "@hunkyard/context";
import { PluginManifestSchema, ShareablePolicySchema } from "@hunkyard/domain";
import { createSqliteSessionStore } from "@hunkyard/storage";
import { createGitFixture, createLocalModelFixture, withUserConfig } from "@hunkyard/testing";
import { expect, test } from "vitest";
import { createRuntime, startServer } from "./runtime";

test("durable service reruns retained or recaptured snapshots without rewriting older run provenance", async () => {
	const fixture = await createLocalModelFixture();
	const runtime = await createRuntime(fixture.root);
	try {
		const first = await runtime.service.start();
		await runtime.service.execute(first.id);
		const completed = await runtime.service.get(first.id);
		if (!completed) throw new Error("Missing session");
		await writeFile(join(fixture.root, "example.ts"), "export const value = 3;\n");
		await fixture.git("add", "example.ts");
		const rerun = await runtime.service.rerun(first.id, completed.revision);
		if (!rerun) throw new Error("Missing rerun");
		expect(rerun.snapshot).toEqual(first.snapshot);
		expect(rerun.runId).not.toBe(first.runId);
		await runtime.service.execute(first.id);
		const second = await runtime.service.get(first.id);
		if (!second) throw new Error("Missing second run");
		await expect(runtime.service.rerun(first.id, completed.revision, { recapture: true })).rejects.toThrow("revision conflict");
		const captured = await runtime.service.rerun(first.id, second.revision, { recapture: true });
		expect(captured?.snapshot.diff).toContain("value = 3");
		await runtime.service.execute(first.id);
		const history = await runtime.service.runs(first.id);
		expect(history).toHaveLength(3);
		expect(history[0]?.snapshot).toEqual(first.snapshot);
		expect(history.every((run) => run.status === "completed" && run.context?.snapshotId === run.snapshot.id)).toBe(true);
		expect(await runtime.service.snapshots(first.id)).toHaveLength(2);
		expect((await runtime.service.get(first.id))?.state).toBe("interactive");
		await expect(createRuntime(fixture.root)).rejects.toThrow("owns this repository");
	} finally {
		await runtime.close();
		await fixture.dispose();
	}
});

test("runtime freezes a granted plugin manifest and refuses one without its grants", async () =>
	withUserConfig(async (fixture) => {
		await writeFile(join(fixture.root, "example.ts"), "export const value = 2;\n");
		await fixture.git("add", "example.ts");
		const plugin = PluginManifestSchema.parse({
			apiVersion: 1,
			id: "resource-lifetime",
			version: "1.0.0",
			description: "Find resource leaks.",
			permissions: ["snapshot:read"],
			instructions: "Find leaks in changed lines.",
		});
		await expect(createRuntime(fixture.root, { plugin: { manifest: plugin, grants: [] } })).rejects.toThrow(/requires/);
		const runtime = await createRuntime(fixture.root, {
			plugin: { manifest: plugin, grants: ["snapshot:read"] },
		});
		try {
			const session = await runtime.service.start();
			expect((await runtime.store.get(session.id))?.policy.plugin).toEqual(plugin);
			expect(session.policy.sources.some((source) => source.path === "plugin://resource-lifetime@1.0.0")).toBe(true);
		} finally {
			await runtime.close();
		}
	}));

const policy = {
	version: 1 as const,
	instructions: [],
	sources: [],
	exclusions: [],
	hash: createHash("sha256")
		.update(JSON.stringify({ version: 1, instructions: [], sources: [], exclusions: [] }))
		.digest("hex"),
};

test("shared policies cannot supply privacy or endpoints; explicit grant freezes rules/exclusions without changing defaults", async () => {
	const shared = ShareablePolicySchema.parse({
		version: 1,
		name: "Team review",
		rules: ["Check cancellation."],
		exclude: ["private/**"],
		review: { profile: "standard" },
	});
	for (const extension of [{ privacy: "cloud-allowed" }, { endpoint: "https://evil.test" }, { agentModels: { correctness: { provider: "openai" } } }])
		expect(() => ShareablePolicySchema.parse({ ...shared, review: { ...shared.review, ...extension } })).toThrow();
	expect(() =>
		withSharedPolicy(policy, {
			...shared,
			rules: Array.from({ length: 13 }, () => "x".repeat(4000)),
		}),
	).toThrow(/48 KB/);
	const enriched = withSharedPolicy(policy, shared);
	expect(policy.instructions).toEqual([]);
	expect(enriched.hash).not.toBe(policy.hash);
	const fixture = await createGitFixture();
	const directory = await mkdtemp(join(tmpdir(), "hunkyard-power-config-"));
	const old = process.env.HUNKYARD_USER_CONFIG;
	process.env.HUNKYARD_USER_CONFIG = join(directory, "config.json");
	try {
		await expect(createRuntime(fixture.root, { sharedPolicy: { policy: shared, granted: false } })).rejects.toThrow(/permission/);
		await writeFile(join(fixture.root, "example.ts"), "export const value = 2;\n");
		await fixture.git("add", ".");
		const runtime = await createRuntime(fixture.root, {
			sharedPolicy: { policy: shared, granted: true },
		});
		const session = await runtime.service.start({});
		expect(session.plan?.options.profile).toBe("standard");
		expect(session.policy.sources.find((source) => source.format === "shareable-policy-v1")?.content).toBe(JSON.stringify(shared));
		await runtime.close();
		const reopened = await createRuntime(fixture.root);
		expect((await reopened.service.plan()).options.profile).toBe("quick");
		expect((await reopened.service.get(session.id))?.policy.exclusions).toContain("private/**");
		await reopened.close();
	} finally {
		if (old === undefined) delete process.env.HUNKYARD_USER_CONFIG;
		else process.env.HUNKYARD_USER_CONFIG = old;
		await fixture.dispose();
		await rm(directory, { recursive: true, force: true });
	}
});

test("startServer learned-rules endpoints synthesize suggestions, gate .hunkyard/review.md writes on approval, and support removal", async () => {
	const fixture = await createLocalModelFixture();
	const reservation = createServer();
	await new Promise<void>((resolve) => reservation.listen(0, "127.0.0.1", resolve));
	const address = reservation.address();
	if (!address || typeof address === "string") throw new Error("Missing API port");
	await new Promise<void>((resolve) => reservation.close(() => resolve()));
	const server = await startServer(fixture.root, address.port);
	try {
		const baseSession = await server.service.start();
		await server.service.execute(baseSession.id);
		const completed = await server.service.get(baseSession.id);
		if (!completed) throw new Error("Missing completed session");
		const store = createSqliteSessionStore(fixture.root);
		for (let count = 0; count < 2; count += 1) {
			const sid = randomUUID();
			const runId = randomUUID();
			const finding = {
				id: randomUUID(),
				file: "example.ts",
				line: 1,
				side: "new" as const,
				severity: "low" as const,
				title: "Nit style preference",
				explanation: "Stylistic note",
				evidence: "export const value = 2;",
				recommendation: "Keep as is",
				status: "open" as const,
				snapshotId: completed.snapshot.id,
				runId,
				model: completed.target.model,
				provider: completed.target.provider,
				policyHash: completed.policy.hash,
				promptVersion: "correctness-v2" as const,
			};
			const storeSession = {
				...completed,
				id: sid,
				runId,
				revision: 0,
				findings: [finding],
				orchestration: undefined,
				plan: undefined,
			};
			await store.save(storeSession);
			const state = await server.service.interaction.read(sid);
			await server.service.interaction.transition(sid, finding.id, {
				revision: state.revision,
				runId,
				status: "dismissed",
				reason: "preference",
			});
		}
		const headers = {
			authorization: `Bearer ${server.token}`,
			origin: server.origin,
			"x-hunkyard-csrf": "1",
			"content-type": "application/json",
		};
		const listed = await (await fetch(`${server.origin}/api/v1/learned-rules`, { headers })).json();
		expect(listed.suggestions).toHaveLength(1);
		expect(listed.approved).toEqual([]);
		const suggestion = listed.suggestions[0];

		const approvedRes = await fetch(`${server.origin}/api/v1/learned-rules`, {
			method: "POST",
			headers,
			body: JSON.stringify({ action: "approve", id: suggestion.id, text: suggestion.text, consent: true }),
		});
		expect(approvedRes.status).toBe(200);
		const approvedBody = await approvedRes.json();
		expect(approvedBody.suggestions).toEqual([]);
		expect(approvedBody.approved).toEqual([{ id: suggestion.id, text: suggestion.text }]);
		expect(await readFile(join(fixture.root, ".hunkyard", "review.md"), "utf8")).toContain(suggestion.text);

		const policyBody = await (await fetch(`${server.origin}/api/v1/policy`, { headers })).json();
		expect(policyBody.policy.sources.some((source: { path: string }) => source.path === ".hunkyard/review.md")).toBe(true);

		const removedRes = await fetch(`${server.origin}/api/v1/learned-rules`, {
			method: "POST",
			headers,
			body: JSON.stringify({ action: "remove", id: suggestion.id, text: suggestion.text }),
		});
		expect(removedRes.status).toBe(200);
		expect(await removedRes.json()).toEqual({ suggestions: [], approved: [] });
	} finally {
		await server.close();
		await fixture.dispose();
	}
});
