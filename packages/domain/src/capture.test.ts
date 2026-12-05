import { expect, test } from "vitest";
import { CaptureRequestSchema } from "./capture";

test("scope/path schemas refuse traversal, remote scopes, and implicit untracked inclusion in commit sources", () => {
	for (const input of [{ kind: "pull-request" }, { paths: ["../private"] }, { kind: "staged", includeUntracked: true }])
		expect(CaptureRequestSchema.safeParse(input).success).toBe(false);
});
