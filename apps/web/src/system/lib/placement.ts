export type Side = "top" | "bottom" | "left" | "right";
export type Align = "start" | "center" | "end";
type Box = { top: number; left: number; width: number; height: number };

const opposite: Record<Side, Side> = { top: "bottom", bottom: "top", left: "right", right: "left" };
const margin = 8;

const roomOn = (side: Side, anchor: Box, viewport: { width: number; height: number }) => {
	const room: Record<Side, number> = {
		top: anchor.top,
		bottom: viewport.height - anchor.top - anchor.height,
		left: anchor.left,
		right: viewport.width - anchor.left - anchor.width,
	};
	return room[side];
};

const alongAxis = (start: number, anchorSize: number, size: number, align: Align) => {
	if (align === "start") return start;
	if (align === "end") return start + anchorSize - size;
	return start + (anchorSize - size) / 2;
};

const clamp = (value: number, size: number, limit: number) => Math.max(margin, Math.min(value, limit - size - margin));

export const placeFloating = (options: {
	anchor: Box;
	floating: { width: number; height: number };
	viewport: { width: number; height: number };
	side: Side;
	align: Align;
	offset: number;
}) => {
	const { anchor, floating, viewport, align, offset } = options;
	const vertical = options.side === "top" || options.side === "bottom";
	const needed = (vertical ? floating.height : floating.width) + offset + margin;
	const flipped = opposite[options.side];
	const side =
		roomOn(options.side, anchor, viewport) < needed && roomOn(flipped, anchor, viewport) > roomOn(options.side, anchor, viewport)
			? flipped
			: options.side;
	const main: Record<Side, number> = {
		top: anchor.top - floating.height - offset,
		bottom: anchor.top + anchor.height + offset,
		left: anchor.left - floating.width - offset,
		right: anchor.left + anchor.width + offset,
	};
	if (vertical) {
		return { side, top: main[side], left: clamp(alongAxis(anchor.left, anchor.width, floating.width, align), floating.width, viewport.width) };
	}
	return { side, left: main[side], top: clamp(alongAxis(anchor.top, anchor.height, floating.height, align), floating.height, viewport.height) };
};
