import type { AgentId } from "@hunkyard/domain";
import styles from "./ReviewerList.module.css";
import { reviewerNames } from "./reviewers";

/** The reviewers by name; with `detail`, what each one looks for. */
export const ReviewerList = ({ reviewers, detail = false, label }: { reviewers: readonly AgentId[]; detail?: boolean; label: string }) => (
	<ul className={detail ? styles.detailed : styles.inline} aria-label={label}>
		{reviewers.map((id) => (
			<li key={id} className={styles.reviewer}>
				<span className={styles.name}>{reviewerNames[id].name}</span>
				{detail && <span className={styles.focus}>{reviewerNames[id].focus}</span>}
			</li>
		))}
	</ul>
);
