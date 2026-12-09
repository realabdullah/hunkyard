import { type PointerEvent, useRef } from "react";
import type { MapLayout } from "../model/map-layout";
import styles from "./AtlasMap.module.css";
import type { Camera } from "./use-camera";

const mapWidth = 160;
const mapHeight = 104;
const pad = 8;

type MinimapProps = {
	layout: MapLayout;
	camera: Camera;
	viewSize: { width: number; height: number };
	current: string | null;
	panTo: (worldX: number, worldY: number) => void;
};

/** Overview card for larger reviews: shows every file in miniature and pans the map where you click or drag. */
export const Minimap = ({ layout, camera, viewSize, current, panTo }: MinimapProps) => {
	const dragging = useRef(false);
	const scale = Math.min((mapWidth - pad * 2) / Math.max(1, layout.width), (mapHeight - pad * 2) / Math.max(1, layout.height));
	const offsetX = (mapWidth - layout.width * scale) / 2;
	const offsetY = (mapHeight - layout.height * scale) / 2;

	const move = (event: PointerEvent<SVGSVGElement>) => {
		const rect = event.currentTarget.getBoundingClientRect();
		const worldX = (event.clientX - rect.left - offsetX) / scale;
		const worldY = (event.clientY - rect.top - offsetY) / scale;
		panTo(worldX, worldY);
	};

	const viewX = offsetX + (-camera.x / camera.z) * scale;
	const viewY = offsetY + (-camera.y / camera.z) * scale;
	const viewW = (viewSize.width / camera.z) * scale;
	const viewH = (viewSize.height / camera.z) * scale;

	return (
		<div className={styles.minimap} aria-hidden="true">
			<svg
				width={mapWidth}
				height={mapHeight}
				viewBox={`0 0 ${mapWidth} ${mapHeight}`}
				onPointerDown={(event) => {
					dragging.current = true;
					event.currentTarget.setPointerCapture(event.pointerId);
					move(event);
				}}
				onPointerMove={(event) => {
					if (dragging.current) move(event);
				}}
				onPointerUp={() => {
					dragging.current = false;
				}}
				onPointerCancel={() => {
					dragging.current = false;
				}}
			>
				<title>Map overview</title>
				{layout.nodes.map((node) => (
					<rect
						key={node.path}
						x={offsetX + node.x * scale}
						y={offsetY + node.y * scale}
						width={Math.max(2, node.w * scale)}
						height={Math.max(2, node.h * scale)}
						rx={1.5}
						className={styles.miniNode}
						data-current={node.path === current || undefined}
						data-outside={node.lane === "outside" || undefined}
					/>
				))}
				<rect x={viewX} y={viewY} width={Math.max(8, viewW)} height={Math.max(8, viewH)} rx={3} className={styles.miniFrame} />
			</svg>
		</div>
	);
};
