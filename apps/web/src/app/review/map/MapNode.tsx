import type { Finding, FindingStatus } from "@hunkyard/domain";
import { cx, Icon } from "../../../system";
import { isSettled, severityWord, type Tone, toneOf } from "../model/findings";
import type { Placed } from "../model/map-layout";
import { splitPath } from "../model/paths";
import { type Candidate, type FileView, pinsShown } from "../model/review-model";
import type { ReviewerProgress } from "../model/run-progress";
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
	/** While reviewers run: one tick per reviewer, and what they have flagged in this file so far. */
	run: LiveRun | null;
};

export type LiveRun = { reviewers: ReviewerProgress[]; candidates: Map<string, Candidate[]> };

const Ticks = ({ reviewers }: { reviewers: ReviewerProgress[] }) => (
	<div className={styles.ticks} aria-hidden="true">
		{reviewers.map((reviewer) => (
			<span key={reviewer.id} className={styles.tick} data-stage={reviewer.stage} />
		))}
	</div>
);

/** What reviewers have flagged so far, before the verifier checks it: not yet decidable, so not buttons. */
const CandidatePins = ({ candidates }: { candidates: Candidate[] }) => {
	if (!candidates.length) return <p className={styles.quiet}>Nothing flagged yet</p>;
	return (
		<ul className={styles.pins} aria-label="Flagged so far, waiting for the verifier">
			{candidates.slice(0, pinsShown).map((candidate) => (
				<li key={`${candidate.line}${candidate.title}`} className={styles.pin} data-tone={toneOf[candidate.severity]} data-candidate>
					<span className={styles.candidateDot} aria-hidden="true" />
					<span className={styles.pinTitle}>{candidate.title}</span>
					<small>L{candidate.line}</small>
				</li>
			))}
		</ul>
	);
};

const toneRank: Record<Tone, number> = { high: 3, medium: 2, low: 1 };

const worstTone = (findings: Finding[]) => {
	const tones = findings.map((finding) => toneOf[finding.severity]);
	return tones.sort((a, b) => toneRank[b] - toneRank[a])[0];
};

const position = (place: Placed, positioned: boolean) => (positioned ? { left: place.x, top: place.y, height: place.h } : undefined);

const describe = (file: FileView, read: boolean) => {
	const count = file.findings.length;
	const findings = count === 1 ? "1 finding" : `${count || "no"} findings`;
	return `${file.order}. ${file.stop.path}, ${file.stop.added} added, ${file.stop.removed} removed, ${findings}${read ? ", read" : ""}`;
};

/** One changed file on the map: its place on the route, the shape of its change, and its findings as pins. */
export const MapNode = ({ file, place, read, current, focusedId, status, openFile, focus, positioned, run }: NodeProps) => {
	const { dir, name } = splitPath(file.stop.path);
	const more = file.findings.length - pinsShown;
	const open = run ? [] : file.findings.filter((finding) => !isSettled(status(finding)));
	const tone = worstTone(open);
	const nodeHint =
		file.findings.length > 0 ? `Open ${name} · ${file.findings.length} finding${file.findings.length === 1 ? "" : "s"}` : `Open ${name}`;
	return (
		<li
			className={styles.node}
			style={position(place, positioned)}
			data-current={current || undefined}
			data-read={read || undefined}
			data-tone={tone}
			data-hint={nodeHint}
		>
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
				{tone && (
					<span className={styles.count} data-tone={tone} aria-hidden="true">
						{open.length}
					</span>
				)}
				<span className={styles.delta} aria-hidden="true">
					<span className={styles.add}>+{file.stop.added}</span> <span className={styles.del}>−{file.stop.removed}</span>
				</span>
			</button>
			<div className={styles.print} aria-hidden="true">
				{file.print.map((cell) => (
					<i key={cell.at} data-kind={cell.kind} data-tone={cell.tone ?? undefined} />
				))}
			</div>
			{run && <Ticks reviewers={run.reviewers} />}
			{run ? (
				<CandidatePins candidates={run.candidates.get(file.stop.path) ?? []} />
			) : file.findings.length ? (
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
