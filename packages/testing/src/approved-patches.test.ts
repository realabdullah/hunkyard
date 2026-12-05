import * as fs from "node:fs/promises";
import { readFile, symlink, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Interaction } from "@hunkyard/domain";
import { expect, test, vi } from "vitest";
import { createInteractionFixture } from "./interaction-fixture";

vi.mock("node:fs/promises", async (importOriginal) => {
	const actual = await importOriginal<typeof import("node:fs/promises")>();
	return { ...actual, rename: vi.fn(actual.rename) };
});

const propose = async (f: Awaited<ReturnType<typeof createInteractionFixture>>) => {
	const state = await f.service.interaction.propose(f.session.id, {
		revision: (await f.service.interaction.read(f.session.id)).revision,
		runId: f.session.runId,
		file: "example.ts",
		replacement: "export const value = 3;\n",
	});
	const patch = state.patches.at(-1);
	if (!patch) throw new Error("Missing patch");
	return { state, patch };
};
const approve = async (f: Awaited<ReturnType<typeof createInteractionFixture>>, state: Interaction, patchId: string, isolated = false) => {
	const approved = await f.service.interaction.approve(f.session.id, patchId, {
		revision: state.revision,
		approved: true,
		isolated,
	});
	return { revision: approved.revision, approvalToken: approved.patches.at(-1)?.approvalToken };
};
test("patch requires approval, applies exact bytes, preserves index/backup and refuses newer edits or replay", async () => {
	const f = await createInteractionFixture();
	try {
		const { state, patch } = await propose(f);
		const index = await f.git("write-tree");
		expect(patch.preview).toContain("-export const value = 2;");
		await expect(
			f.service.interaction.apply(f.session.id, patch.id, {
				revision: state.revision,
				approvalToken: crypto.randomUUID(),
			}),
		).rejects.toThrow("explicit approval");
		const approved = await approve(f, state, patch.id);
		await writeFile(join(f.root, "example.ts"), "newer unstaged edits\n");
		const conflict = await f.service.interaction.apply(f.session.id, patch.id, approved);
		expect(conflict.patches[0]?.status).toBe("conflict");
		expect(await readFile(join(f.root, "example.ts"), "utf8")).toBe("newer unstaged edits\n");
		await writeFile(join(f.root, "example.ts"), "export const value = 2;\n");
		const next = await propose(f);
		const nextApproval = await approve(f, next.state, next.patch.id);
		const applied = await f.service.interaction.apply(f.session.id, next.patch.id, nextApproval);
		expect(applied.patches[1]?.status).toBe("applied");
		expect(await readFile(join(f.root, "example.ts"), "utf8")).toBe("export const value = 3;\n");
		expect(await readFile(applied.patches[1]?.backup ?? "", "utf8")).toBe("export const value = 2;\n");
		expect(await f.git("write-tree")).toBe(index);
		await expect(
			f.service.interaction.apply(f.session.id, next.patch.id, {
				...nextApproval,
				revision: applied.revision,
			}),
		).rejects.toThrow("unused explicit approval");
		expect((await f.store.runs(f.session.id))[0]?.snapshot).toEqual(f.session.snapshot);
	} finally {
		await f.dispose();
	}
});
test("patch rejects traversal and symlinks; isolated experiment preserves developer edits", async () => {
	const f = await createInteractionFixture();
	try {
		await expect(
			f.service.interaction.propose(f.session.id, {
				revision: 0,
				runId: f.session.runId,
				file: "../example.ts",
				replacement: "bad",
			}),
		).rejects.toThrow();
		const first = await propose(f);
		await unlink(join(f.root, "example.ts"));
		await symlink("outside.ts", join(f.root, "example.ts"));
		const failed = await f.service.interaction.apply(f.session.id, first.patch.id, await approve(f, first.state, first.patch.id));
		expect(failed.patches[0]?.error).toContain("symlinks");
		await unlink(join(f.root, "example.ts"));
		await writeFile(join(f.root, "example.ts"), "developer changes");
		const next = await propose(f);
		const result = await f.service.interaction.apply(f.session.id, next.patch.id, await approve(f, next.state, next.patch.id, true));
		expect(result.patches[1]?.status).toBe("applied");
		expect(await readFile(join(f.root, "example.ts"), "utf8")).toBe("developer changes");
		expect(await readFile(join(result.patches[1]?.destination ?? "", "example.ts"), "utf8")).toBe("export const value = 3;\n");
	} finally {
		await f.dispose();
	}
});

test("an editor recreating the destination during publication wins; both byte streams are retained", async () => {
	const f = await createInteractionFixture();
	const renameMock = vi.mocked(fs.rename);
	const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
	try {
		const { state, patch } = await propose(f);
		const approval = await approve(f, state, patch.id);
		renameMock.mockImplementationOnce(async (from, to) => {
			await actual.rename(from, to);
			await writeFile(join(f.root, "example.ts"), "editor-created replacement\n");
		});
		const result = await f.service.interaction.apply(f.session.id, patch.id, approval);
		expect(result.patches[0]?.status).toBe("conflict");
		expect(await readFile(join(f.root, "example.ts"), "utf8")).toBe("editor-created replacement\n");
		expect(await readFile(join(f.root, `example.ts.hunkyard-${patch.id}.bak`), "utf8")).toBe("export const value = 2;\n");
	} finally {
		renameMock.mockImplementation(actual.rename);
		await f.dispose();
	}
});
test("a patch carrying redaction placeholders is refused before it can be written", async () => {
	const f = await createInteractionFixture();
	try {
		await expect(
			f.service.interaction.propose(f.session.id, {
				revision: (await f.service.interaction.read(f.session.id)).revision,
				runId: f.session.runId,
				file: "example.ts",
				replacement: 'export const token = "[REDACTED]";\n',
			}),
		).rejects.toThrow("redacted placeholders");
		expect(await readFile(join(f.root, "example.ts"), "utf8")).toBe("export const value = 2;\n");
	} finally {
		await f.dispose();
	}
});
