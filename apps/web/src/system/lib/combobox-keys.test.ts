import { describe, expect, it } from "vitest";
import { comboboxKey } from "./combobox-keys";

const enabled = [true, false, true];
const closed = { open: false, active: -1 };

describe("combobox keys", () => {
	it("opens on ArrowDown at the first option, or with no option active under Alt", () => {
		expect(comboboxKey(closed, "ArrowDown", false, enabled).state).toEqual({ open: true, active: 0 });
		expect(comboboxKey(closed, "ArrowDown", true, enabled).state).toEqual({ open: true, active: -1 });
	});

	it("opens on ArrowUp at the last option and wraps past disabled options", () => {
		expect(comboboxKey(closed, "ArrowUp", false, enabled).state).toEqual({ open: true, active: 2 });
		expect(comboboxKey({ open: true, active: 2 }, "ArrowDown", false, enabled).state.active).toBe(0);
	});

	it("commits the active option on Enter and closes", () => {
		expect(comboboxKey({ open: true, active: 2 }, "Enter", false, enabled)).toEqual({ state: closed, handled: true, commit: 2 });
	});

	it("leaves Enter to the form when no option is active", () => {
		expect(comboboxKey({ open: true, active: -1 }, "Enter", false, enabled).handled).toBe(false);
		expect(comboboxKey(closed, "Enter", false, enabled).handled).toBe(false);
	});

	it("closes on the first Escape and clears the text on the second", () => {
		const first = comboboxKey({ open: true, active: 0 }, "Escape", false, enabled);
		expect(first).toEqual({ state: closed, handled: true });
		expect(comboboxKey(first.state, "Escape", false, enabled).clear).toBe(true);
	});
});
