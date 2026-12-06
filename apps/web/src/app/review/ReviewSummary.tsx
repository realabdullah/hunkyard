import { Badge, Button, EmptyState, ErrorState, LoadingState } from "../../system";
import { shortcut } from "../keys/keymap";
import { findingsText, isLive, sessionTitle, statusText, timeAgo } from "../workspace/session-text";
import { useWorkspace } from "../workspace/Workspace";
import styles from "./ReviewSummary.module.css";

const filesShown = 8;

/** Until C4 builds the review workspace, the current UI opens the review itself. */
const openInCurrentUi = (id: string) => window.location.assign(`/#session=${id}`);

/** A review's status while the Atlas workspace is still to come: what ran, how it ended, and the way in. */
export const ReviewSummary = ({ id }: { id: string }) => {
	const { sessions, go, reload } = useWorkspace();
	if (sessions.state === "loading") return <LoadingState className={styles.card} title="Loading the review…" />;
	if (sessions.state === "error")
		return (
			<ErrorState
				className={styles.card}
				title="Couldn’t load this review"
				description={sessions.message}
				action={<Button onClick={() => void reload()}>Try again</Button>}
			/>
		);
	const session = sessions.value.find((entry) => entry.id === id);
	if (!session)
		return (
			<EmptyState
				className={styles.card}
				title="This review isn’t in this repository"
				description="It may have been deleted, or it belongs to another project."
				action={
					<Button variant="primary" shortcut={shortcut("newReview")} onClick={() => go({ kind: "start" })}>
						Start a new review
					</Button>
				}
			/>
		);
	const live = isLive(session.status);
	const rest = session.snapshot.files.length - filesShown;
	return (
		<section className={styles.card} aria-labelledby="review-title">
			<p className={styles.kicker}>Started {timeAgo(session.createdAt)}</p>
			<h1 id="review-title" className={styles.title}>
				{sessionTitle(session)}
			</h1>
			<p className={styles.status} role="status" aria-busy={live || undefined}>
				{live && <span className={styles.spinner} aria-hidden="true" />}
				<Badge tone={session.status === "failed" ? "high" : "neutral"}>{statusText[session.status]}</Badge>
				{live ? "Reviewers are reading the change." : findingsText(session.findingCount)}
			</p>
			<ul className={styles.files} aria-label="Files in this review">
				{session.snapshot.files.slice(0, filesShown).map((file) => (
					<li key={file}>
						<code>{file}</code>
					</li>
				))}
				{rest > 0 && <li className={styles.more}>and {rest} more</li>}
			</ul>
			<p className={styles.note}>The review workspace arrives with the next slice. Until then it opens in the current UI, with this connection.</p>
			<div className={styles.actions}>
				<Button variant="primary" onClick={() => openInCurrentUi(session.id)}>
					Open the review
				</Button>
				<Button variant="quiet" shortcut={shortcut("newReview")} onClick={() => go({ kind: "start" })}>
					New review
				</Button>
			</div>
		</section>
	);
};
