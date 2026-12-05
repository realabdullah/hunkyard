import { spawn } from "node:child_process";
import { loadTarget, updateConfig } from "@hunkyard/context";
import { createRuntime } from "@hunkyard/server/runtime";
import { expect, test } from "vitest";
import { createLocalModelFixture } from "./local-model-fixture";

test("actual killed reviewer is recovered once by new runtime; a reader never recovers a live owner", async () => {
	const fixture = await createLocalModelFixture();
	let child: ReturnType<typeof spawn> | undefined;
	try {
		const target = await loadTarget(fixture.root);
		await updateConfig(fixture.root, { model: { ...target, model: "slow" } });
		const requested = new Promise<void>((resolve) => fixture.onRequest(resolve));
		child = spawn(process.execPath, ["--import", "tsx", "apps/cli/src/index.ts", "review", "--staged", "--repo", fixture.root, "--json"], {
			env: { ...process.env, HUNKYARD_USER_CONFIG: fixture.configFile },
			stdio: ["ignore", "pipe", "pipe"],
		});
		const exited = new Promise<void>((resolve, reject) => {
			child?.once("exit", () => resolve());
			child?.once("error", reject);
		});
		await Promise.race([
			requested,
			new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Review never reached model")), 7000).unref()),
		]);
		const reader = await createRuntime(fixture.root, { writer: false });
		const active = (await reader.service.list())[0];
		expect(active?.status).toBe("running");
		await reader.close();
		await expect(createRuntime(fixture.root)).rejects.toThrow("owns this repository");
		child.kill("SIGKILL");
		await exited;
		const recovered = await createRuntime(fixture.root);
		try {
			expect(recovered.recovered).toBe(1);
			const session = active ? await recovered.service.get(active.id) : null;
			expect(session?.status).toBe("cancelled");
			expect(session?.state).toBe("interactive");
			expect(session?.snapshot).toEqual(active?.snapshot);
			await updateConfig(fixture.root, { model: target });
			if (!session) throw new Error("Recovered session missing");
			await recovered.service.rerun(session.id, session.revision);
			await recovered.service.execute(session.id);
			expect(await recovered.service.runs(session.id)).toHaveLength(2);
		} finally {
			await recovered.close();
		}
		const again = await createRuntime(fixture.root);
		expect(again.recovered).toBe(0);
		await again.close();
	} finally {
		child?.kill("SIGKILL");
		await fixture.dispose();
	}
}, 15000);
