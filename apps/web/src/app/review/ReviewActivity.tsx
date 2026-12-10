import { useEffect, useRef } from "react";
import { Icon } from "../../system";
import type { ActivityEntry, ReviewerProgress } from "./model/run-progress";
import styles from "./ReviewActivity.module.css";

type ActivityProps = {
	live: boolean;
	reviewers: ReviewerProgress[];
	entries: ActivityEntry[];
};

/** Live reasoning and tool-use stream while reviewers work, and a collapsible recap once finished. */
export const ReviewActivity = ({ live, reviewers, entries }: ActivityProps) => {
	const listRef = useRef<HTMLOListElement>(null);
	const count = entries.length;

	useEffect(() => {
		const el = listRef.current;
		if (el && count > 0) el.scrollTop = el.scrollHeight;
	}, [count]);

	return (
		<section className={styles.panel} aria-label="Review process">
			{reviewers.length > 0 && (
				<ul className={styles.agents} aria-label="Reviewers">
					{reviewers.map((reviewer) => (
						<li key={reviewer.id} className={styles.agent} data-stage={reviewer.stage}>
							{reviewer.stage === "done" ? <Icon name="check" size={11} /> : <i aria-hidden="true" />}
							<span>{reviewer.id}</span>
						</li>
					))}
				</ul>
			)}
			<ol ref={listRef} className={styles.stream} aria-live={live ? "polite" : "off"}>
				{entries.length === 0 ? (
					<li className={styles.entry} data-active={live || undefined}>
						<span className={styles.rail} aria-hidden="true" />
						<span className={styles.body}>Preparing frozen snapshot and context…</span>
					</li>
				) : (
					entries.map((entry, index) => {
						const active = live && index === entries.length - 1 && entry.kind !== "done" && entry.kind !== "error";
						return (
							<li key={entry.id} className={styles.entry} data-kind={entry.kind} data-active={active || undefined}>
								<span className={styles.rail} aria-hidden="true" />
								<span className={styles.body}>
									<span className={styles.who}>{entry.agent}</span>
									<span className={styles.text}>{entry.text}</span>
									{entry.detail && <code className={styles.detail}>{entry.detail}</code>}
									{entry.meta && <span className={styles.meta}>{entry.meta}</span>}
								</span>
							</li>
						);
					})
				)}
			</ol>
		</section>
	);
};
