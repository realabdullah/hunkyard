import { useSyncExternalStore } from "react";

const query = "(width <= 760px)";

const subscribe = (onChange: () => void) => {
	const list = window.matchMedia(query);
	list.addEventListener("change", onChange);
	return () => list.removeEventListener("change", onChange);
};

/** True on a phone-width screen, where the map turns into the route list and the lens into a sheet. */
export const useNarrow = () => useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);
