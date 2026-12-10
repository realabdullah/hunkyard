import type { Interaction, ReviewSession } from "@hunkyard/domain";
import { type ReactNode, useEffect, useState } from "react";
import { Button, Kbd, Menu, type MenuEntry } from "../../system";
import { keymap, type ShortcutId, shortcut } from "../keys/keymap";
import { isLive } from "../workspace/session-text";
import { runIdOf } from "./model/findings";
import type { ReviewModel } from "./model/review-model";
import { type ActivityEntry, elapsed, type RunProgress } from "./model/run-progress";
import { ReviewActivity } from "./ReviewActivity";
import styles from "./ReviewWorkspace.module.css";

type StatusProps = {
	session: ReviewSession;
	runs: ReviewSession[];
	historical: boolean;
	model: ReviewModel;
	progress: RunProgress;
	activity: ActivityEntry[];
	comparisons: Interaction["comparisons"];
	busy: boolean;
	chooseRun: (runId: string | null) => void;
	runMenu: MenuEntry[];
	cancel: () => void;
	handOff?: (() => void) | undefined;
	handoffCount?: number | undefined;
	children?: ReactNode;
};

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** Ticks once a second while a run is live, so the clock moves without refetching anything. */
const useNow = (on: boolean) => {
	const [now, setNow] = useState(Date.now());
	useEffect(() => {
		if (!on) return;
		const timer = window.setInterval(() => setNow(Date.now()), 1000);
		return () => window.clearInterval(timer);
	}, [on]);
	return now;
};

const Dots = () => (
	<span className={styles.dots} aria-hidden="true">
		<i />
		<i />
		<i />
	</span>
);

const liveText = (session: ReviewSession, progress: RunProgress) => {
	if (session.status === "queued") return "Waiting to start";
	if (progress.active === "verifier") return "Verifying";
	if (progress.active) return `Reviewing · ${progress.active}`;
	const done = progress.reviewers.filter((reviewer) => reviewer.stage === "done").length;
	return progress.reviewers.length ? `Reviewing · ${done} of ${progress.reviewers.length} done` : "Reviewing";
};

/** What changed since the run before: findings seen again, back again after a fix, and gone. */
const comparedText = (comparisons: Interaction["comparisons"]) => {
	const count = (outcome: Interaction["comparisons"][number]["outcome"]) => comparisons.filter((entry) => entry.outcome === outcome).length;
	const parts = [
		count("matched") + count("uncertain") ? `${count("matched") + count("uncertain")} seen again` : null,
		count("reintroduced") ? `${count("reintroduced")} back after a fix` : null,
		count("stale") ? `${count("stale")} gone` : null,
	].filter(Boolean);
	return parts.length ? `Since the last run: ${parts.join(" · ")}` : null;
};

const Settled = ({ session, model }: { session: ReviewSession; model: ReviewModel }) => {
	if (session.status === "failed" || session.status === "cancelled")
		return (
			<span className={styles.failed}>
				{session.status === "failed" ? `The review failed${session.error ? `: ${session.error}` : "."}` : "The review was stopped."}
			</span>
		);
	const { left } = model;
	if (!left.total)
		return (
			<span>
				<b>Done</b>
				<span className={styles.muted}>every finding decided, every file read</span>
			</span>
		);
	return (
		<span>
			<b className={styles.count}>{left.total}</b> left
			<span className={styles.muted}>
				{plural(left.decisions, "decision")} · {plural(left.files, "file")}
			</span>
		</span>
	);
};

/** Where the review stands, in one line: the live run with its clock, or what is left; plus the run it shows and how to run it again. */
export const ReviewStatus = ({
	session,
	runs,
	historical,
	model,
	progress,
	activity,
	comparisons,
	busy,
	chooseRun,
	runMenu,
	cancel,
	handOff,
	handoffCount = 0,
	children,
}: StatusProps) => {
	const live = isLive(session.status);
	const now = useNow(live);
	const [showProcess, setShowProcess] = useState(live);
	useEffect(() => {
		setShowProcess(live);
	}, [live]);
	const index = runs.findIndex((run) => runIdOf(run) === runIdOf(session));
	const compared = live || historical ? null : comparedText(comparisons.filter((entry) => entry.runId === runIdOf(session)));
	const hasProcess = live || activity.length > 0;
	return (
		<div className={styles.statusGroup}>
			<div className={styles.status} role="status">
				{live ? (
					<span className={styles.live}>
						<Dots />
						{liveText(session, progress)}
						<span className={styles.clock}>{elapsed(progress.startedAt, now)}</span>
					</span>
				) : (
					<Settled session={session} model={model} />
				)}
				{!live && children}
				{!live && !historical && handOff && (
					<Button size="sm" variant={handoffCount ? "primary" : "secondary"} shortcut={shortcut("verdict")} disabled={busy} onClick={handOff}>
						{handoffCount ? `Hand off · ${handoffCount}` : "Hand off"}
					</Button>
				)}
				{hasProcess && (
					<Button size="sm" variant="quiet" aria-expanded={showProcess} aria-pressed={showProcess} onClick={() => setShowProcess((open) => !open)}>
						Process
					</Button>
				)}
				{live && !historical && (
					<Button size="sm" variant="quiet" disabled={busy} onClick={cancel}>
						Stop
					</Button>
				)}
				{runMenu.length > 0 && (
					<Menu
						label="Runs"
						align="start"
						entries={runMenu}
						trigger={(props) => (
							<button {...props} type="button" className={styles.runButton}>
								{runs.length > 1 ? `Run ${index + 1} of ${runs.length}` : "Run again"}
							</button>
						)}
					/>
				)}
			</div>
			{historical && (
				<p className={styles.subline}>
					An older run, kept as it was.{" "}
					<button type="button" className={styles.link} onClick={() => chooseRun(null)}>
						Back to the latest
					</button>
				</p>
			)}
			{compared && <p className={styles.subline}>{compared}</p>}
			{showProcess && hasProcess && <ReviewActivity live={live} reviewers={progress.reviewers} entries={activity} />}
		</div>
	);
};

const hints: { ids: ShortcutId[]; text: string }[] = [
	{ ids: ["nextFinding", "previousFinding"], text: "findings" },
	{ ids: ["overview"], text: "overview" },
	{ ids: ["nextFile"], text: "next on route" },
	{ ids: ["accept", "fix", "dismiss"], text: "decide" },
	{ ids: ["verdict"], text: "hand off" },
	{ ids: ["lens"], text: "map" },
	{ ids: ["keys"], text: "keys" },
];

export const ReviewHints = ({ hasMinimap = false }: { hasMinimap?: boolean }) => (
	<ul className={styles.hints} data-minimap={hasMinimap || undefined} aria-label="Keyboard hints">
		{hints.map(({ ids, text }) => (
			<li key={text}>
				{ids.map((id) => (
					<Kbd key={id} keys={keymap[id].keys} />
				))}
				{text}
			</li>
		))}
	</ul>
);
