import { Button, ErrorState, LoadingState } from "../../system";
import { shortcut } from "../keys/keymap";
import { useWorkspace } from "../workspace/Workspace";
import { ReviewView } from "./ReviewView";
import styles from "./ReviewWorkspace.module.css";
import { useReview } from "./use-review";

/** Loads one review and hands it to the map and lens; draws loading and failure on their own. */
export const ReviewWorkspace = ({ id }: { id: string }) => {
	const { go } = useWorkspace();
	const { review, value, events, ...actions } = useReview(id);
	if (review.state === "loading") return <LoadingState className={styles.state} title="Loading the review…" />;
	if (review.state === "error")
		return (
			<ErrorState
				className={styles.state}
				title="Couldn’t open this review"
				description={review.message}
				action={
					<>
						<Button onClick={() => void actions.reload()}>Try again</Button>
						<Button variant="quiet" shortcut={shortcut("newReview")} onClick={() => go({ kind: "start" })}>
							Start a new review
						</Button>
					</>
				}
			/>
		);
	if (!value) return <LoadingState className={styles.state} title="Loading the review…" />;
	return (
		<ReviewView
			session={value.session}
			runs={value.runs}
			historical={value.historical}
			interaction={value.interaction}
			events={events}
			actions={actions}
		/>
	);
};
