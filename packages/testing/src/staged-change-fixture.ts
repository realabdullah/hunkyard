import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { loadTarget, resolvePolicy } from "@hunkyard/context";
import type { ModelTarget, ReviewPolicyBundle, ReviewSnapshot } from "@hunkyard/domain";
import { captureStaged } from "@hunkyard/git";
import { type GitFixture, withUserConfig } from "./user-config-fixture";

export const stagedFinding = {
	file: "example.ts",
	line: 1,
	side: "new" as const,
	severity: "major" as const,
	title: "Fixture defect",
	explanation: "Synthetic contract finding",
	evidence: "value = 2",
	recommendation: "Fixture fix",
};

export const withStagedChange = (
	run: (deps: GitFixture & { target: ModelTarget; snapshot: ReviewSnapshot; policy: ReviewPolicyBundle }) => Promise<void>,
) =>
	withUserConfig(async (fixture) => {
		await writeFile(join(fixture.root, "example.ts"), "export const value = 2;\n");
		await fixture.git("add", "example.ts");
		const snapshot = await captureStaged(fixture.root);
		await run({ ...fixture, snapshot, target: await loadTarget(fixture.root), policy: await resolvePolicy(fixture.root) });
	});
