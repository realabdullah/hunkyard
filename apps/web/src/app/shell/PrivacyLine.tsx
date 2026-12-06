import { Popover } from "../../system";
import { type Destination, privacyOf } from "../start/destinations";
import { ReviewPlanSummary } from "../start/ReviewPlanSummary";
import styles from "./PrivacyLine.module.css";

const headline = { local: "Local only", leaves: "Code leaves this machine", "needs-consent": "Cloud model refused" };

const whereText = (destinations: readonly Destination[]) => {
	const [first] = destinations;
	if (!first) return "";
	if (destinations.length > 1) return `${destinations.length} destinations`;
	return `${first.model} · ${first.host}`;
};

/** Always on screen: where code goes. Quiet while it stays here, loud the moment it would leave. */
export const PrivacyLine = ({ destinations }: { destinations: readonly Destination[] }) => {
	if (!destinations.length) {
		return (
			<span className={styles.line}>
				<span className={styles.dot} aria-hidden="true" />
				<span className={styles.pending}>Checking where code goes…</span>
			</span>
		);
	}
	const state = privacyOf(destinations);
	return (
		<Popover
			label="Where code goes"
			title="Where this review sends code"
			align="end"
			trigger={(props) => (
				<button {...props} type="button" className={styles.line} data-state={state}>
					<span className={styles.dot} aria-hidden="true" />
					<span className={styles.headline}>{headline[state]}</span>
					<code className={styles.where}>{whereText(destinations)}</code>
				</button>
			)}
		>
			<ReviewPlanSummary destinations={destinations} />
		</Popover>
	);
};
