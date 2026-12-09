import { useEffect, useRef } from "react";
import { IconButton } from "../../../system";
import { shortcut } from "../../keys/keymap";
import { useHotkeys } from "../../keys/use-hotkeys";
import type { Lane } from "../model/map-layout";
import type { ReviewModel } from "../model/review-model";
import { useNarrow } from "../use-narrow";
import type { SelectionState } from "../use-selection";
import styles from "./AtlasMap.module.css";
import { Edges } from "./Edges";
import { GhostNode, type LiveRun, MapNode } from "./MapNode";
import { Minimap } from "./Minimap";
import { useCamera } from "./use-camera";

const laneTitles: Record<Lane, string> = {
	calls: "Calls flow left to right",
	standalone: "Standalone files",
	outside: "Outside the review",
};

// Below this zoom node text is too small to read, so nodes drop to name, fingerprint and pin marks.
const farZoom = 0.7;
const minimapThreshold = 12;

/** The change as terrain: files placed by call order, with a camera that follows the file in the lens. */
export const AtlasMap = ({ model, selection, run }: { model: ReviewModel; selection: SelectionState; run: LiveRun | null }) => {
	const viewport = useRef<HTMLDivElement>(null);
	const { layout } = model;
	const currentPath = selection.current?.stop.path ?? null;
	const focusBox = (selection.lens && layout.nodes.find((node) => node.path === currentPath)) || null;
	const { camera, viewSize, dragging, fit, zoomBy, panTo, reveal, handlers } = useCamera(viewport, layout, focusBox);
	const narrow = useNarrow();
	useHotkeys({ fit, zoomIn: () => zoomBy(1.2), zoomOut: () => zoomBy(1 / 1.2) });

	useEffect(() => {
		if (focusBox) reveal(focusBox);
	}, [focusBox, reveal]);

	const routeNodes = layout.nodes.filter((node) => node.lane !== "outside");
	const order = new Map(model.route.map((stop, index) => [stop.path, index]));
	routeNodes.sort((a, b) => (order.get(a.path) ?? 0) - (order.get(b.path) ?? 0));
	const ghosts = layout.nodes.filter((node) => node.lane === "outside");

	return (
		<div className={styles.map} data-far={(!narrow && camera.z < farZoom) || undefined}>
			<div ref={viewport} className={styles.viewport} data-dragging={dragging || undefined} data-hint="Drag to pan · ⌘-scroll to zoom" {...handlers}>
				<div
					className={styles.world}
					style={
						narrow
							? undefined
							: { width: layout.width, height: layout.height, transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.z})` }
					}
				>
					{layout.lanes.map(({ lane, y }) => (
						<p key={lane} className={styles.lane} style={{ top: y }} aria-hidden="true">
							{laneTitles[lane]}
						</p>
					))}
					{layout.groups.map((group) => (
						<p key={`${group.label}-${group.y}`} className={styles.group} style={{ top: group.y }} aria-hidden="true">
							{group.label} · {group.count}
						</p>
					))}
					<Edges layout={layout} current={currentPath} />
					<ol className={styles.nodes} aria-label="Files in route order">
						{routeNodes.map((place) => {
							const file = model.files.get(place.path);
							if (!file) return null;
							return (
								<MapNode
									key={place.path}
									file={file}
									place={place}
									read={model.read.has(place.path)}
									current={selection.lens && place.path === currentPath}
									focusedId={selection.lens ? (selection.focused?.id ?? null) : null}
									status={model.status}
									openFile={selection.openFile}
									focus={selection.focus}
									positioned={!narrow}
									run={run}
								/>
							);
						})}
					</ol>
					{ghosts.length > 0 && (
						<ul className={styles.nodes} aria-label="Outside the review">
							{ghosts.map((place) => (
								<GhostNode key={place.path} place={place} why={model.outside.get(place.path) ?? "Left out of the review"} positioned={!narrow} />
							))}
						</ul>
					)}
				</div>
			</div>
			{!narrow && layout.nodes.length >= minimapThreshold && (
				<Minimap layout={layout} camera={camera} viewSize={viewSize} current={currentPath} panTo={panTo} />
			)}
			<fieldset className={styles.zoom}>
				<legend className="visually-hidden">Zoom</legend>
				<IconButton icon="minus" label="Zoom out" shortcut={shortcut("zoomOut")} size="sm" onClick={() => zoomBy(1 / 1.2)} />
				<span className={styles.percent}>{Math.round(camera.z * 100)}%</span>
				<IconButton icon="plus" label="Zoom in" shortcut={shortcut("zoomIn")} size="sm" onClick={() => zoomBy(1.2)} />
				<IconButton icon="fit" label="Fit the map" shortcut={shortcut("fit")} size="sm" onClick={fit} />
			</fieldset>
		</div>
	);
};
