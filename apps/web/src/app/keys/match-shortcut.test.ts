import { describe, expect, it } from "vitest";
import { type KeyPress, matchesShortcut } from "./match-shortcut";

const press = (key: string, held: Partial<KeyPress> = {}): KeyPress => ({
	key,
	metaKey: false,
	ctrlKey: false,
	altKey: false,
	shiftKey: false,
	...held,
});

describe("matchesShortcut", () => {
	it("reads mod as Command on a Mac and Control elsewhere", () => {
		expect(matchesShortcut(press("k", { metaKey: true }), ["mod", "K"], true)).toBe(true);
		expect(matchesShortcut(press("k", { ctrlKey: true }), ["mod", "K"], true)).toBe(false);
		expect(matchesShortcut(press("k", { ctrlKey: true }), ["mod", "K"], false)).toBe(true);
	});

	it("does not fire a plain-letter shortcut while a modifier is held", () => {
		expect(matchesShortcut(press("n"), ["N"], true)).toBe(true);
		expect(matchesShortcut(press("n", { metaKey: true }), ["N"], true)).toBe(false);
		expect(matchesShortcut(press("N", { shiftKey: true }), ["N"], true)).toBe(false);
		expect(matchesShortcut(press("R", { shiftKey: true }), ["shift", "R"], true)).toBe(true);
	});

	it("accepts a symbol typed with Shift without naming Shift", () => {
		expect(matchesShortcut(press("?", { shiftKey: true }), ["?"], true)).toBe(true);
	});

	it("maps named keys to their event names", () => {
		expect(matchesShortcut(press("Enter", { metaKey: true }), ["mod", "enter"], true)).toBe(true);
		expect(matchesShortcut(press("Enter"), ["mod", "enter"], true)).toBe(false);
	});
});
