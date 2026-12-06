import { describe, expect, it } from "vitest";
import { placeFloating } from "./placement";

const viewport = { width: 400, height: 300 };
const floating = { width: 160, height: 120 };

describe("floating placement", () => {
	it("flips to the other side when the preferred side has no room", () => {
		const anchor = { top: 250, left: 20, width: 80, height: 30 };
		expect(placeFloating({ anchor, floating, viewport, side: "bottom", align: "start", offset: 6 })).toMatchObject({ side: "top", top: 124 });
	});

	it("keeps the preferred side while it has room", () => {
		const anchor = { top: 140, left: 20, width: 80, height: 20 };
		expect(placeFloating({ anchor, floating, viewport, side: "bottom", align: "start", offset: 6 }).side).toBe("bottom");
	});

	it("clamps along the edge so the panel stays inside the viewport", () => {
		const anchor = { top: 20, left: 370, width: 24, height: 24 };
		expect(placeFloating({ anchor, floating, viewport, side: "bottom", align: "center", offset: 6 }).left).toBe(232);
	});
});
