export type RowWindow = { start: number; end: number; topPad: number; bottomPad: number };

export const virtualThreshold = 250;
export const defaultRowHeight = 22;
const overscan = 40;

/** Computes the visible slice of a long diff and its top/bottom spacers so 10k-line files only mount ~100 rows. */
export const computeRowWindow = ({
	count,
	scrollTop,
	viewportHeight,
	rowHeight = defaultRowHeight,
	pinnedIndex = -1,
}: {
	count: number;
	scrollTop: number;
	viewportHeight: number;
	rowHeight?: number;
	pinnedIndex?: number;
}): RowWindow => {
	if (count <= virtualThreshold) return { start: 0, end: count, topPad: 0, bottomPad: 0 };
	const visibleStart = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
	const visibleEnd = Math.min(count, Math.ceil((scrollTop + Math.max(viewportHeight, 400)) / rowHeight) + overscan);
	let start = visibleStart;
	let end = visibleEnd;
	if (pinnedIndex >= 0 && pinnedIndex < count) {
		if (pinnedIndex < start) start = Math.max(0, pinnedIndex - 10);
		if (pinnedIndex >= end) end = Math.min(count, pinnedIndex + 10);
	}
	return {
		start,
		end,
		topPad: start * rowHeight,
		bottomPad: Math.max(0, (count - end) * rowHeight),
	};
};
