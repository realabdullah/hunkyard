import { type KeyboardEvent, type PointerEvent, useCallback, useEffect, useRef, useState } from "react";

const storageKey = "hunkyard.lensWidth";
const minWidth = 420;
const maxWidth = 1200;
const minMapWidth = 260;
const step = 32;

const clampWidth = (width: number) => {
	const ceiling = Math.min(maxWidth, Math.max(minWidth, window.innerWidth - minMapWidth));
	return Math.round(Math.min(ceiling, Math.max(minWidth, width)));
};

const readStored = (): number | null => {
	try {
		const raw = Number(localStorage.getItem(storageKey));
		return Number.isFinite(raw) && raw >= minWidth ? clampWidth(raw) : null;
	} catch {
		return null;
	}
};

const writeStored = (value: number | null) => {
	try {
		if (value === null) localStorage.removeItem(storageKey);
		else localStorage.setItem(storageKey, String(value));
	} catch {
		// Storage blocked: the width still applies for this session.
	}
};

/** Drag and keyboard resizing for the docked code lens, persisted per browser. */
export const useLensWidth = () => {
	const [width, setWidth] = useState<number | null>(readStored);
	const [dragging, setDragging] = useState(false);
	const origin = useRef<{ x: number; startWidth: number } | null>(null);

	const apply = useCallback((next: number | null) => {
		const clamped = next === null ? null : clampWidth(next);
		setWidth(clamped);
		writeStored(clamped);
	}, []);

	useEffect(() => {
		if (width === null) return;
		const onResize = () => setWidth((current) => (current === null ? null : clampWidth(current)));
		window.addEventListener("resize", onResize);
		return () => window.removeEventListener("resize", onResize);
	}, [width]);

	const onPointerDown = (event: PointerEvent<HTMLElement>) => {
		if (event.button !== 0) return;
		const lens = event.currentTarget.nextElementSibling;
		const currentWidth = width ?? (lens instanceof HTMLElement ? lens.getBoundingClientRect().width : 640);
		origin.current = { x: event.clientX, startWidth: currentWidth };
		event.currentTarget.setPointerCapture(event.pointerId);
		setDragging(true);
	};

	const onPointerMove = (event: PointerEvent<HTMLElement>) => {
		const start = origin.current;
		if (!start) return;
		apply(start.startWidth + (start.x - event.clientX));
	};

	const onPointerUp = () => {
		origin.current = null;
		setDragging(false);
	};

	const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
		const current = width ?? Math.round(window.innerWidth * 0.54);
		if (event.key === "ArrowLeft") {
			event.preventDefault();
			apply(current + step);
		} else if (event.key === "ArrowRight") {
			event.preventDefault();
			apply(current - step);
		} else if (event.key === "Home") {
			event.preventDefault();
			apply(null);
		}
	};

	return {
		width,
		dragging,
		min: minWidth,
		max: maxWidth,
		reset: () => apply(null),
		handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp, onKeyDown },
	};
};
