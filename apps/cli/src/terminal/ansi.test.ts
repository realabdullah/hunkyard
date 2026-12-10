import { describe, expect, it } from "vitest";
import { createAnsi, shouldUseColor, stripAnsi, truncateAnsi, visibleLength } from "./ansi";

describe("terminal ANSI utilities", () => {
	it("respects NO_COLOR, FORCE_COLOR, TERM=dumb, and isTTY precedence", () => {
		expect(shouldUseColor({ isTTY: true, env: {} })).toBe(true);
		expect(shouldUseColor({ isTTY: false, env: {} })).toBe(false);
		expect(shouldUseColor({ isTTY: true, env: { NO_COLOR: "1", FORCE_COLOR: "1" } })).toBe(false);
		expect(shouldUseColor({ isTTY: true, env: { NO_COLOR: "" } })).toBe(true);
		expect(shouldUseColor({ isTTY: false, env: { FORCE_COLOR: "1" } })).toBe(true);
		expect(shouldUseColor({ isTTY: true, env: { FORCE_COLOR: "0" } })).toBe(false);
		expect(shouldUseColor({ isTTY: true, env: { TERM: "dumb" } })).toBe(false);
	});

	it("strips ANSI escapes and truncates styled strings safely without color bleed", () => {
		const ansi = createAnsi(true);
		const plain = createAnsi(false);
		const styled = `${ansi.red("hello")} ${ansi.bold("world")}`;
		expect(plain.red("hello")).toBe("hello");
		expect(stripAnsi(styled)).toBe("hello world");
		expect(visibleLength(styled)).toBe(11);

		const clipped = truncateAnsi(styled, 8);
		expect(stripAnsi(clipped)).toBe("hello w…");
		expect(clipped.endsWith("\x1b[0m…")).toBe(true);
		expect(truncateAnsi(styled, 20)).toBe(styled);
		expect(truncateAnsi(styled, 0)).toBe("");
	});
});
