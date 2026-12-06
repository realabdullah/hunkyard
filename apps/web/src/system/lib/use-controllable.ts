import { useState } from "react";

export const useControllable = <T>(value: T | undefined, fallback: T, onChange?: (next: T) => void): [T, (next: T) => void] => {
	const [own, setOwn] = useState(fallback);
	const current = value === undefined ? own : value;
	const set = (next: T) => {
		if (value === undefined) setOwn(next);
		onChange?.(next);
	};
	return [current, set];
};
