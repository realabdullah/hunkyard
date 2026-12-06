import { describe, expect, it } from "vitest";
import { filterCommands } from "./command-filter";

const entries = [
	{ label: "Start a review", group: "Review" },
	{ label: "Keyboard shortcuts", group: "Help", keywords: ["keys"] },
	{ label: "Staged · 7 files", group: "Recent reviews" },
	{ label: "Increased contrast", group: "Appearance" },
];

describe("filterCommands", () => {
	it("keeps every entry in order for an empty query", () => {
		expect(filterCommands(entries, "  ").map((entry) => entry.label)).toEqual(entries.map((entry) => entry.label));
	});

	it("ranks a label match above a group match", () => {
		expect(filterCommands(entries, "rev").map((entry) => entry.label)).toEqual(["Start a review", "Staged · 7 files"]);
	});

	it("requires every typed word to match somewhere", () => {
		expect(filterCommands(entries, "recent staged").map((entry) => entry.label)).toEqual(["Staged · 7 files"]);
		expect(filterCommands(entries, "recent contrast")).toEqual([]);
	});

	it("matches keywords the label does not show", () => {
		expect(filterCommands(entries, "keys").map((entry) => entry.label)).toEqual(["Keyboard shortcuts"]);
	});
});
