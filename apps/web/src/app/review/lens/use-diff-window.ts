import { type RefObject, useEffect, useState } from "react";
import { computeRowWindow, defaultRowHeight, type RowWindow, virtualThreshold } from "../model/virtual-window";

/** Tracks the scroll position of the lens body so long diffs only mount rows near the viewport. */
export const useDiffWindow = (container: RefObject<HTMLDivElement | null>, count: number, pinnedIndex: number): RowWindow => {
	const [scroll, setScroll] = useState({ top: 0, height: 700 });
	const active = count > virtualThreshold;

	useEffect(() => {
		if (!active) return;
		const scroller = container.current?.parentElement;
		if (!scroller) return;
		const sync = () => setScroll({ top: scroller.scrollTop, height: scroller.clientHeight || 700 });
		sync();
		scroller.addEventListener("scroll", sync, { passive: true });
		const observer = new ResizeObserver(sync);
		observer.observe(scroller);
		return () => {
			scroller.removeEventListener("scroll", sync);
			observer.disconnect();
		};
	}, [active, container]);

	useEffect(() => {
		if (!active || pinnedIndex < 0) return;
		const scroller = container.current?.parentElement;
		if (!scroller) return;
		const targetTop = pinnedIndex * defaultRowHeight;
		const inView = targetTop >= scroller.scrollTop && targetTop <= scroller.scrollTop + scroller.clientHeight - 80;
		if (!inView) scroller.scrollTop = Math.max(0, targetTop - Math.round(scroller.clientHeight / 3));
	}, [active, container, pinnedIndex]);

	return computeRowWindow({ count, scrollTop: scroll.top, viewportHeight: scroll.height, pinnedIndex });
};
