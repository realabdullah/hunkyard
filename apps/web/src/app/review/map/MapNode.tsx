import type { Finding, FindingStatus } from "@hunkyard/domain";
import { cx, Icon } from "../../../system";
import { isSettled, severityWord, toneOf } from "../model/findings";
import type { Placed } from "../model/map-layout";
import { splitPath } from "../model/paths";
import { type FileView, pinsShown } from "../model/review-model";
import styles from "./AtlasMap.module.css";

type NodeProps = {
	file: FileView;
	place: Placed;
	read: boolean;
	current: boolean;
	focusedId: string | null;
	status: (finding: Finding) => FindingStatus;
	openFile: (path: string) => void;
	focus: (findingId: string) => void;
	/** False on a phone, where nodes stack as a list instead of sitting at map positions. */
	positioned: boolean;
};

const position = (place: Placed, positioned: boolean) => (positioned ? { left: place.x, top: place.y, height: place.h } : undefined);

const describe = (file: FileView, read: boolean) => {
	const count = file.findings.length;
	const findings = count === 1 ? "1 finding" : `${count || "no"} findings`;
	return `${file.order}. ${file.stop.path}, ${file.stop.added} added, ${file.stop.removed} removed, ${findings}${read ? ", read" : ""}`;
};

/** One changed file on the map: its place on the route, the shape of its change, and its findings as pins. */
export const MapNode = ({ file, place, read, current, focusedId, status, openFile, focus, positioned }: NodeProps) => {
	const { dir, name } = splitPath(file.stop.path);
	const more = file.findings.length - pinsShown;
	return (
		<li className={styles.node} style={position(place, positioned)} data-current={current || undefined} data-read={read || undefined}>
			<button
				type="button"
				className={styles.head}
				aria-label={describe(file, read)}
				aria-current={current || undefined}
				onClick={() => openFile(file.stop.path)}
			>
				<span className={styles.order} aria-hidden="true">
					{read ? <Icon name="check" size={11} /> : file.order}
				</span>
				<code className={styles.path}>
					<span className={styles.dir}>{dir}</span>
					<b>{name}</b>
				</code>
				<span className={styles.delta} aria-hidden="true">
					<span className={styles.add}>+{file.stop.added}</span> <span className={styles.del}>−{file.stop.removed}</span>
				</span>
			</button>
			<div className={styles.print} aria-hidden="true">
				{file.print.map((cell) => (
					<i key={cell.at} data-kind={cell.kind} data-tone={cell.tone ?? undefined} />
				))}
			</div>
			{file.findings.length ? (
				<ul className={styles.pins}>
					{file.findings.slice(0, pinsShown).map((finding) => (
						<li key={finding.id}>
							<button
								type="button"
								className={styles.pin}
								data-tone={toneOf[finding.severity]}
								data-done={isSettled(status(finding)) || undefined}
								aria-current={focusedId === finding.id || undefined}
								aria-label={`${finding.title}, ${severityWord[finding.severity]}, line ${finding.line}${isSettled(status(finding)) ? ", decided" : ""}`}
								onClick={() => focus(finding.id)}
							>
								<i aria-hidden="true" />
								<span className={styles.pinTitle}>{finding.title}</span>
								<small>L{finding.line}</small>
							</button>
						</li>
					))}
					{more > 0 && (
						<li className={styles.more}>
							<button type="button" onClick={() => openFile(file.stop.path)}>
								{more} more
							</button>
						</li>
					)}
				</ul>
			) : (
				<p className={styles.quiet}>No findings</p>
			)}
		</li>
	);
};

/** A file the review left out, drawn as a dashed ghost so the gap is visible in context. */
export const GhostNode = ({ place, why, positioned }: { place: Placed; why: string; positioned: boolean }) => {
	const { dir, name } = splitPath(place.path);
	return (
		<li className={cx(styles.node, styles.ghost)} style={position(place, positioned)}>
			<p className={styles.ghostHead}>
				<Icon name="eyeOff" size={13} />
				<code className={styles.path}>
					<span className={styles.dir}>{dir}</span>
					<b>{name}</b>
				</code>
			</p>
			<p className={styles.why}>{why}</p>
		</li>
	);
};
