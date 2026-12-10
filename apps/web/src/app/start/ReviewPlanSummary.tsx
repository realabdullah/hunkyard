import { cx } from "../../system";
import type { Destination, Reach } from "./destinations";
import { ReviewerList } from "./ReviewerList";
import styles from "./ReviewPlanSummary.module.css";

const reachText: Record<Reach, (destination: Destination) => string> = {
	local: () => "Stays on this machine",
	leaves: () => "Leaves this machine over HTTPS",
	cli: (destination) => `Leaves through your ${destination.provider} login`,
	"needs-consent": () => "Refused until you allow cloud models for this repository",
};

const dotClass = (reach: Reach) => {
	if (reach === "local") return styles.local;
	if (reach === "needs-consent") return styles.refused;
	return styles.away;
};

const reachClass = (reach: Reach) => {
	if (reach === "local") return styles.reach;
	if (reach === "needs-consent") return cx(styles.reach, styles.refusedText);
	return cx(styles.reach, styles.loud);
};

/** Where the review sends code: each destination once, how code gets there, and which reviewers use it. */
export const ReviewPlanSummary = ({ destinations }: { destinations: readonly Destination[] }) => (
	<ul className={styles.list} aria-label="Where code goes">
		{destinations.map((destination) => (
			<li key={destination.key} className={styles.destination}>
				<span className={cx(styles.dot, dotClass(destination.reach))} aria-hidden="true" />
				<div className={styles.body}>
					<p className={styles.name}>
						{destination.provider} <code className={styles.model}>{destination.model}</code>
					</p>
					<p className={styles.where}>
						<code>{destination.host}</code>
						<span className={reachClass(destination.reach)}>{reachText[destination.reach](destination)}</span>
					</p>
					{destination.reviewers.length > 0 && <ReviewerList reviewers={destination.reviewers} label={`Reviewers using ${destination.provider}`} />}
				</div>
			</li>
		))}
	</ul>
);
