import { type KeyboardEvent, useRef } from "react";
import { indexForKey, type Orientation } from "./list-navigation";

export const useRoving = (options: { enabled: readonly boolean[]; current: number; orientation: Orientation; onMove: (index: number) => void }) => {
	const items = useRef<Array<HTMLElement | null>>([]);
	const itemRef = (index: number) => (element: HTMLElement | null) => {
		items.current[index] = element;
	};
	const onKeyDown = (event: KeyboardEvent) => {
		const next = indexForKey(options.enabled, options.current, event.key, options.orientation);
		if (next === undefined) return;
		event.preventDefault();
		options.onMove(next);
		items.current[next]?.focus();
	};
	return { itemRef, onKeyDown };
};
