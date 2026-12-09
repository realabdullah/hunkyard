import { describe, expect, it } from "vitest";
import { groupThreshold, layoutMap } from "./map-layout";
import type { Stop } from "./route";

const stop = (path: string): Stop => ({
	path,
	status: "M",
	role: "code",
	added: 4,
	removed: 1,
	uses: [],
	usedBy: [],
});

describe("layoutMap", () => {
	it("groups standalone files by directory once a review reaches 40 files", () => {
		const route = Array.from({ length: groupThreshold }, (_, index) =>
			stop(index < 20 ? `apps/web/file-${index}.ts` : `packages/core/file-${index}.ts`),
		);
		const layout = layoutMap(route, [], () => 120);
		expect(layout.groups.map((group) => [group.label, group.count])).toEqual([
			["apps/web", 20],
			["packages/core", 20],
		]);
		expect(layout.nodes).toHaveLength(groupThreshold);
	});

	it("keeps small reviews ungrouped", () => {
		const route = [stop("apps/web/a.ts"), stop("packages/core/b.ts")];
		const layout = layoutMap(route, [], () => 120);
		expect(layout.groups).toEqual([]);
	});
});
