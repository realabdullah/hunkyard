import type { MapLayout } from "../model/map-layout";
import styles from "./AtlasMap.module.css";

const anchorY = 21;

/** The import lines between files, drawn from the file that is used to the file that uses it. */
export const Edges = ({ layout, current }: { layout: MapLayout; current: string | null }) => (
	<svg className={styles.edges} width={layout.width} height={layout.height} aria-hidden="true">
		{layout.edges.map(({ from, to }) => {
			const sx = from.x + from.w;
			const sy = from.y + anchorY;
			const ex = to.x;
			const ey = to.y + anchorY;
			const mid = (sx + ex) / 2;
			const lit = current === from.path || current === to.path;
			return (
				<g key={`${from.path}>${to.path}`} data-lit={lit || undefined}>
					<path d={`M${sx} ${sy} C${mid} ${sy}, ${mid} ${ey}, ${ex} ${ey}`} />
					<circle cx={ex} cy={ey} r={3} />
				</g>
			);
		})}
	</svg>
);
