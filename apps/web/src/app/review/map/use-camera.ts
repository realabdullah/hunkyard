import { type PointerEvent, type RefObject, useCallback, useEffect, useRef, useState } from "react";

export type Camera = { x: number; y: number; z: number };
type Box = { x: number; y: number; w: number; h: number };

const minZoom = 0.35;
const maxZoom = 1.6;
const margin = 40;
// Floating cards cover the top and bottom of the map; keep content clear of them.
const topClear = 64;
const bottomClear = 72;

const clampZoom = (z: number) => Math.min(maxZoom, Math.max(minZoom, z));

const fitted = (view: DOMRect, world: { width: number; height: number }): Camera => {
	const z = clampZoom(Math.min(1, (view.width - margin * 2) / world.width, (view.height - topClear - bottomClear) / world.height));
	return { x: Math.max(margin, (view.width - world.width * z) / 2), y: topClear, z };
};

/** Pan and zoom for the map: drag or scroll to pan, ⌘/Ctrl-scroll to zoom at the pointer, and a camera that brings a box into view. */
export const useCamera = (viewport: RefObject<HTMLDivElement | null>, world: { width: number; height: number }, focus: Box | null) => {
	const [camera, setCamera] = useState<Camera>({ x: margin, y: topClear, z: 1 });
	const [viewSize, setViewSize] = useState({ width: 800, height: 600 });
	const [dragging, setDragging] = useState(false);
	const drag = useRef<{ x: number; y: number } | null>(null);

	const fit = useCallback(() => {
		const rect = viewport.current?.getBoundingClientRect();
		if (rect?.width) {
			setViewSize({ width: rect.width, height: rect.height });
			setCamera(fitted(rect, world));
		}
	}, [viewport, world]);

	const panBy = useCallback((dx: number, dy: number) => {
		setCamera((current) => ({ ...current, x: current.x + dx, y: current.y + dy }));
	}, []);

	const panTo = useCallback(
		(worldX: number, worldY: number) => {
			const rect = viewport.current?.getBoundingClientRect();
			if (!rect?.width) return;
			setCamera((current) => ({ ...current, x: rect.width / 2 - worldX * current.z, y: rect.height / 2 - worldY * current.z }));
		},
		[viewport],
	);

	const zoomBy = useCallback(
		(factor: number, at?: { x: number; y: number }) => {
			const rect = viewport.current?.getBoundingClientRect();
			if (!rect) return;
			const point = at ?? { x: rect.width / 2, y: rect.height / 2 };
			setCamera((current) => {
				const z = clampZoom(current.z * factor);
				return { z, x: point.x - ((point.x - current.x) * z) / current.z, y: point.y - ((point.y - current.y) * z) / current.z };
			});
		},
		[viewport],
	);

	/** Pans just enough to show the box, leaving the camera alone when it is already in view. */
	const reveal = useCallback(
		(box: Box) => {
			const rect = viewport.current?.getBoundingClientRect();
			if (!rect?.width) return;
			setCamera((current) => {
				const left = current.x + box.x * current.z;
				const top = current.y + box.y * current.z;
				const right = left + box.w * current.z;
				const bottom = top + box.h * current.z;
				const inView = left >= margin && right <= rect.width - margin && top >= topClear && bottom <= rect.height - bottomClear;
				if (inView) return current;
				const x = rect.width / 2 - (box.x + box.w / 2) * current.z;
				const y = Math.min(topClear - box.y * current.z, rect.height / 2 - (box.y + box.h / 2) * current.z);
				return { ...current, x, y: Math.max(y, rect.height - bottomClear - (box.y + box.h) * current.z) };
			});
		},
		[viewport],
	);

	// Refit whenever the map's share of the screen changes, as when the lens opens, then bring the focus back into view.
	const latest = useRef({ fit, reveal, focus });
	latest.current = { fit, reveal, focus };
	useEffect(() => {
		const element = viewport.current;
		if (!element) return;
		const observer = new ResizeObserver(() => {
			const { fit: refit, reveal: show, focus: box } = latest.current;
			refit();
			if (box) show(box);
		});
		observer.observe(element);
		return () => observer.disconnect();
	}, [viewport]);

	useEffect(() => {
		const element = viewport.current;
		if (!element) return;
		const onWheel = (event: WheelEvent) => {
			event.preventDefault();
			if (event.ctrlKey || event.metaKey) {
				const rect = element.getBoundingClientRect();
				zoomBy(Math.exp(-event.deltaY * 0.004), { x: event.clientX - rect.left, y: event.clientY - rect.top });
				return;
			}
			setCamera((current) => ({ ...current, x: current.x - event.deltaX, y: current.y - event.deltaY }));
		};
		element.addEventListener("wheel", onWheel, { passive: false });
		return () => element.removeEventListener("wheel", onWheel);
	}, [viewport, zoomBy]);

	const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
		if (event.button !== 0 || (event.target instanceof Element && event.target.closest("button, a"))) return;
		drag.current = { x: event.clientX - camera.x, y: event.clientY - camera.y };
		event.currentTarget.setPointerCapture(event.pointerId);
		setDragging(true);
	};
	const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
		const start = drag.current;
		if (start) setCamera((current) => ({ ...current, x: event.clientX - start.x, y: event.clientY - start.y }));
	};
	const onPointerUp = () => {
		drag.current = null;
		setDragging(false);
	};

	return {
		camera,
		viewSize,
		dragging,
		fit,
		zoomBy,
		panBy,
		panTo,
		reveal,
		handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp },
	};
};
