import { describe, expect, it } from "vitest";
import { computeRowWindow, defaultRowHeight, virtualThreshold } from "./virtual-window";

describe("computeRowWindow", () => {
	it("renders every row without spacers when below the threshold", () => {
		expect(computeRowWindow({ count: virtualThreshold, scrollTop: 0, viewportHeight: 600 })).toEqual({
			start: 0,
			end: virtualThreshold,
			topPad: 0,
			bottomPad: 0,
		});
	});

	it("windows a 10,000-line diff to a bounded slice with proportional spacers", () => {
		const scrollTop = 5000 * defaultRowHeight;
		const win = computeRowWindow({ count: 10_000, scrollTop, viewportHeight: 660 });
		expect(win.end - win.start).toBeLessThan(140);
		expect(win.start).toBe(4960);
		expect(win.end).toBe(5070);
		expect(win.topPad).toBe(4960 * defaultRowHeight);
		expect(win.bottomPad).toBe((10_000 - 5070) * defaultRowHeight);
	});

	it("keeps a pinned finding row inside the rendered slice", () => {
		const win = computeRowWindow({ count: 10_000, scrollTop: 0, viewportHeight: 600, pinnedIndex: 4200 });
		expect(win.start).toBeLessThanOrEqual(4200);
		expect(win.end).toBeGreaterThan(4200);
	});
});
