import { type RefObject, useLayoutEffect } from "react";
import { type Align, placeFloating, type Side } from "./placement";

export type FloatingOptions = { side?: Side; align?: Align; offset?: number; matchWidth?: boolean };

export const useFloating = (
	open: boolean,
	anchor: RefObject<HTMLElement | null>,
	floating: RefObject<HTMLElement | null>,
	{ side = "bottom", align = "start", offset = 6, matchWidth = false }: FloatingOptions = {},
) => {
	useLayoutEffect(() => {
		const panel = floating.current;
		if (!open || !panel) return;
		const place = () => {
			const target = anchor.current?.getBoundingClientRect();
			if (!target) return;
			const viewport = { width: window.innerWidth, height: window.innerHeight };
			const offscreen = target.bottom < 0 || target.top > viewport.height || target.right < 0 || target.left > viewport.width;
			panel.style.visibility = offscreen ? "hidden" : "";
			if (matchWidth) panel.style.minWidth = `${target.width}px`;
			const position = placeFloating({ anchor: target, floating: panel.getBoundingClientRect(), viewport, side, align, offset });
			panel.style.top = `${position.top}px`;
			panel.style.left = `${position.left}px`;
			panel.dataset.side = position.side;
		};
		place();
		window.addEventListener("resize", place);
		window.addEventListener("scroll", place, true);
		return () => {
			window.removeEventListener("resize", place);
			window.removeEventListener("scroll", place, true);
		};
	}, [open, anchor, floating, side, align, offset, matchWidth]);
};
