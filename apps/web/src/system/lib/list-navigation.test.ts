import { describe, expect, it } from "vitest";
import { indexForKey, typeaheadIndex } from "./list-navigation";

const enabled = [true, false, true, true, false];

describe("list navigation", () => {
	it("skips disabled items and wraps at both ends", () => {
		expect(indexForKey(enabled, 0, "ArrowDown", "vertical")).toBe(2);
		expect(indexForKey(enabled, 3, "ArrowDown", "vertical")).toBe(0);
		expect(indexForKey(enabled, 0, "ArrowUp", "vertical")).toBe(3);
	});

	it("sends Home and End to the first and last enabled items", () => {
		expect(indexForKey(enabled, 2, "Home", "vertical")).toBe(0);
		expect(indexForKey(enabled, 0, "End", "vertical")).toBe(3);
	});

	it("ignores arrows across the list's orientation", () => {
		expect(indexForKey(enabled, 0, "ArrowRight", "vertical")).toBeUndefined();
		expect(indexForKey(enabled, 0, "ArrowRight", "horizontal")).toBe(2);
	});

	it("matches typeahead from the item after the current one and skips disabled matches", () => {
		const labels = ["Copy path", "Close", "Collapse", "Dismiss", "Comment"];
		expect(typeaheadIndex(labels, enabled, "c", 0)).toBe(2);
		expect(typeaheadIndex(labels, enabled, "c", 2)).toBe(0);
		expect(typeaheadIndex(labels, enabled, "co", 0)).toBe(0);
		expect(typeaheadIndex(labels, enabled, "x", 0)).toBeUndefined();
	});
});
