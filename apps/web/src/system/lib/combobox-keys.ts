import { stepIndex } from "./list-navigation";

export type ComboboxState = { open: boolean; active: number };
type Result = { state: ComboboxState; handled: boolean; commit?: number; clear?: boolean };

const closed: ComboboxState = { open: false, active: -1 };

const handlers: Record<string, (state: ComboboxState, alt: boolean, enabled: readonly boolean[]) => Result> = {
	ArrowDown: (state, alt, enabled) => {
		if (!state.open) return { state: { open: true, active: alt ? -1 : (stepIndex(enabled, -1, 1) ?? -1) }, handled: true };
		return { state: { open: true, active: stepIndex(enabled, state.active, 1) ?? -1 }, handled: true };
	},
	ArrowUp: (state, alt, enabled) => {
		if (state.open && alt) return { state: closed, handled: true };
		const from = state.open && state.active >= 0 ? state.active : enabled.length;
		return { state: { open: true, active: stepIndex(enabled, from, -1) ?? -1 }, handled: true };
	},
	Enter: (state) => {
		if (!state.open || state.active < 0) return { state, handled: false };
		return { state: closed, handled: true, commit: state.active };
	},
	Escape: (state) => {
		if (state.open) return { state: closed, handled: true };
		return { state, handled: true, clear: true };
	},
	Tab: () => ({ state: closed, handled: false }),
};

export const comboboxKey = (state: ComboboxState, key: string, alt: boolean, enabled: readonly boolean[]): Result => {
	const handler = handlers[key];
	if (!handler) return { state, handled: false };
	return handler(state, alt, enabled);
};
