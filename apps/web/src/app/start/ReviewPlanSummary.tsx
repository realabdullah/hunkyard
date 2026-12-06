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

/** Where the review sends code: each destination once, how code gets there, and which reviewers use it. */
export const ReviewPlanSummary = ({ destinations }: { destinations: readonly Destination[] }) => (
	<ul className={styles.list} aria-label="Where code goes">
		{destinations.map((destination) => (
			<li key={destination.key} className={styles.destination}>
				<span className={cx(styles.dot, styles[destination.reach === "local" ? "local" : "away"])} aria-hidden="true" />
				<div className={styles.body}>
					<p className={styles.name}>
						{destination.provider} <code className={styles.model}>{destination.model}</code>
					</p>
					<p className={styles.where}>
						<code>{destination.host}</code>
						<span className={cx(styles.reach, destination.reach !== "local" && styles.loud)}>{reachText[destination.reach](destination)}</span>
					</p>
					{destination.reviewers.length > 0 && <ReviewerList reviewers={destination.reviewers} label={`Reviewers using ${destination.provider}`} />}
				</div>
			</li>
		))}
	</ul>
);
