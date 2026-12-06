import type { ReviewSession } from "@hunkyard/domain";
import { Kbd } from "../../system";
import { keymap, type ShortcutId } from "../keys/keymap";
import { isLive } from "../workspace/session-text";
import type { ReviewModel } from "./model/review-model";
import styles from "./ReviewWorkspace.module.css";

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

const runLine = (session: ReviewSession) => {
	const agents = session.orchestration?.agents ?? [];
	const done = agents.filter((agent) => agent.status === "completed").length;
	if (session.status === "queued") return "Waiting to start";
	return agents.length ? `Reviewing · ${done} of ${agents.length} done` : "Reviewing";
};

/** What is left, or how the run is going: the one line that says where the review stands. */
export const ReviewStatus = ({ session, model }: { session: ReviewSession; model: ReviewModel }) => {
	if (isLive(session.status))
		return (
			<p className={styles.status} role="status">
				<span className={styles.spinner} aria-hidden="true" />
				{runLine(session)}
			</p>
		);
	if (session.status === "failed" || session.status === "cancelled")
		return (
			<p className={styles.status} role="status" data-tone="high">
				{session.status === "failed" ? `The review failed${session.error ? `: ${session.error}` : "."}` : "The review was stopped."}
			</p>
		);
	const { left } = model;
	if (!left.total)
		return (
			<p className={styles.status} role="status">
				<b>Done</b>
				<span className={styles.muted}>every finding decided, every file read</span>
			</p>
		);
	return (
		<p className={styles.status} role="status">
			<b className={styles.count}>{left.total}</b> left
			<span className={styles.muted}>
				{plural(left.decisions, "decision")} · {plural(left.files, "file")}
			</span>
		</p>
	);
};

const hints: { ids: ShortcutId[]; text: string }[] = [
	{ ids: ["nextFinding", "previousFinding"], text: "findings" },
	{ ids: ["nextFile"], text: "next on route" },
	{ ids: ["accept", "dismiss"], text: "decide" },
	{ ids: ["lens"], text: "map" },
	{ ids: ["keys"], text: "keys" },
];

export const ReviewHints = () => (
	<ul className={styles.hints} aria-label="Keyboard hints">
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
