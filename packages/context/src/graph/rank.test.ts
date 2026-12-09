import { expect, test } from "vitest";
import { personalizedRank } from "./rank";

test("personalized PageRank ranks direct weighted neighbours ahead of distant or disconnected nodes", () => {
	const scores = personalizedRank(
		["changed.go", "direct.go", "distant.go", "isolated.go"],
		[
			{ from: "changed.go", to: "direct.go", weight: 3 },
			{ from: "direct.go", to: "distant.go", weight: 1 },
		],
		["changed.go"],
	);
	expect(scores.get("direct.go") ?? 0).toBeGreaterThan(scores.get("distant.go") ?? 0);
	expect(scores.get("distant.go") ?? 0).toBeGreaterThan(scores.get("isolated.go") ?? 0);
	expect(scores.get("isolated.go")).toBe(0);
});
