import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createGitFixture } from "./git-fixture";

export type GitFixture = Awaited<ReturnType<typeof createGitFixture>>;

export const withUserConfig = async (run: (fixture: GitFixture) => Promise<void>) => {
	const fixture = await createGitFixture();
	const directory = await mkdtemp(join(tmpdir(), "hunkyard-config-test-"));
	const previous = process.env.HUNKYARD_USER_CONFIG;
	process.env.HUNKYARD_USER_CONFIG = join(directory, "config.json");
	try {
		await run(fixture);
	} finally {
		if (previous === undefined) delete process.env.HUNKYARD_USER_CONFIG;
		else process.env.HUNKYARD_USER_CONFIG = previous;
		await fixture.dispose();
		await rm(directory, { recursive: true, force: true });
	}
};
