import type { Stop } from "./route";

export type Lane = "calls" | "standalone" | "outside";
export type Placed = { path: string; lane: Lane; x: number; y: number; w: number; h: number };
export type MapGroup = { label: string; y: number; count: number };
export type MapLayout = {
	nodes: Placed[];
	lanes: { lane: Lane; y: number }[];
	groups: MapGroup[];
	edges: { from: Placed; to: Placed }[];
	width: number;
	height: number;
};

export const nodeWidth = 280;
export const groupThreshold = 40;
const columnGap = 84;
const rowGap = 22;
const laneTitle = 30;
const groupTitle = 26;
const groupGap = 32;
const laneGap = 52;

const dirGroup = (path: string) => {
	const parts = path.split("/");
	if (parts.length <= 1) return "Root";
	return parts.length >= 3 ? `${parts[0]}/${parts[1]}` : (parts[0] ?? "Root");
};

const groupedGrid = (paths: string[], lane: Lane, columns: number, top: number, heightOf: (path: string) => number) => {
	const buckets = new Map<string, string[]>();
	for (const path of paths) {
		const key = dirGroup(path);
		const list = buckets.get(key) ?? [];
		list.push(path);
		buckets.set(key, list);
	}
	const placed: Placed[] = [];
	const groups: MapGroup[] = [];
	let y = top;
	for (const [label, bucket] of [...buckets.entries()].sort(([a], [b]) => a.localeCompare(b))) {
		groups.push({ label, y, count: bucket.length });
		const section = grid(bucket, lane, columns, y + groupTitle, heightOf);
		placed.push(...section.placed);
		y = section.bottom + groupGap;
	}
	return { placed, groups, bottom: Math.max(top, y - groupGap) };
};

/** How many steps of `uses` lie below a file: a file that uses nothing in the change sits in column 0. */
const depths = (stops: Stop[]) => {
	const byPath = new Map(stops.map((stop) => [stop.path, stop]));
	const depth = new Map<string, number>();
	const visiting = new Set<string>();
	const measure = (stop: Stop): number => {
		const known = depth.get(stop.path);
		if (known !== undefined) return known;
		if (visiting.has(stop.path)) return 0;
		visiting.add(stop.path);
		const below = stop.uses.map((path) => byPath.get(path)).filter((next) => next !== undefined);
		const value = below.length ? Math.max(...below.map(measure)) + 1 : 0;
		visiting.delete(stop.path);
		depth.set(stop.path, value);
		return value;
	};
	for (const stop of stops) measure(stop);
	return depth;
};

const grid = (paths: string[], lane: Lane, columns: number, top: number, heightOf: (path: string) => number) => {
	const placed: Placed[] = [];
	let y = top;
	for (let start = 0; start < paths.length; start += columns) {
		const row = paths.slice(start, start + columns);
		const tallest = Math.max(...row.map(heightOf));
		row.forEach((path, column) => {
			placed.push({ path, lane, x: column * (nodeWidth + columnGap), y, w: nodeWidth, h: heightOf(path) });
		});
		y += tallest + rowGap;
	}
	return { placed, bottom: y - rowGap };
};

/**
 * Places the change as terrain: files that call each other flow left to right by depth, files
 * nothing in the change touches sit below, and files the review left out get their own lane.
 */
export const layoutMap = (route: Stop[], outside: string[], heightOf: (path: string) => number): MapLayout => {
	const linked = route.filter((stop) => stop.uses.length || stop.usedBy.length);
	const alone = route.filter((stop) => !stop.uses.length && !stop.usedBy.length);
	const depth = depths(linked);
	const grouped = route.length >= groupThreshold;
	const baseColumns = Math.max(3, ...[...depth.values()].map((value) => value + 1));
	const gridColumns = grouped ? Math.max(baseColumns, Math.min(6, Math.ceil(Math.sqrt(alone.length || 1)))) : baseColumns;
	const nodes: Placed[] = [];
	const lanes: MapLayout["lanes"] = [];
	const groups: MapGroup[] = [];
	let top = 0;

	if (linked.length) {
		lanes.push({ lane: "calls", y: top });
		const columnTops = new Map<number, number>();
		for (const stop of linked) {
			const column = depth.get(stop.path) ?? 0;
			const y = columnTops.get(column) ?? top + laneTitle;
			nodes.push({ path: stop.path, lane: "calls", x: column * (nodeWidth + columnGap), y, w: nodeWidth, h: heightOf(stop.path) });
			columnTops.set(column, y + heightOf(stop.path) + rowGap);
		}
		top = Math.max(...columnTops.values()) - rowGap + laneGap;
	}
	const lanesBelow: [Lane, string[]][] = [
		["standalone", alone.map((stop) => stop.path)],
		["outside", outside],
	];
	for (const [lane, paths] of lanesBelow) {
		if (!paths.length) continue;
		lanes.push({ lane, y: top });
		if (grouped && lane === "standalone") {
			const section = groupedGrid(paths, lane, gridColumns, top + laneTitle, heightOf);
			nodes.push(...section.placed);
			groups.push(...section.groups);
			top = section.bottom + laneGap;
			continue;
		}
		const { placed, bottom } = grid(paths, lane, gridColumns, top + laneTitle, heightOf);
		nodes.push(...placed);
		top = bottom + laneGap;
	}

	const byPath = new Map(nodes.map((node) => [node.path, node]));
	const edges = linked.flatMap((stop) =>
		stop.uses.flatMap((dependency) => {
			const from = byPath.get(dependency);
			const to = byPath.get(stop.path);
			return from && to ? [{ from, to }] : [];
		}),
	);
	const width = Math.max(nodeWidth, ...nodes.map((node) => node.x + node.w));
	return { nodes, lanes, groups, edges, width, height: Math.max(0, top - laneGap) };
};
