import { Badge, Button, ErrorState } from "../../system";
import { findingsText, isLive, sessionTitle, statusText, timeAgo } from "../workspace/session-text";
import { useWorkspace } from "../workspace/Workspace";
import styles from "./Start.module.css";

const shown = 5;

export const RecentReviews = () => {
	const { sessions, go, reload } = useWorkspace();
	return (
		<section className={styles.recent} aria-labelledby="recent-title">
			<div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--space-2)" }}>
				<h2 id="recent-title" className={styles.recentTitle}>
					Recent reviews
				</h2>
				{sessions.state === "ready" && sessions.value.length > 0 && (
					<Button size="sm" variant="quiet" onClick={() => go({ kind: "history" })}>
						All history
					</Button>
				)}
			</div>
			{sessions.state === "loading" && (
				<p className={styles.quiet} role="status">
					Loading recent reviews…
				</p>
			)}
			{sessions.state === "error" && (
				<ErrorState
					title="Couldn’t load recent reviews"
					description={sessions.message}
					action={
						<Button size="sm" onClick={() => void reload()}>
							Try again
						</Button>
					}
				/>
			)}
			{sessions.state === "ready" && sessions.value.length === 0 && <p className={styles.quiet}>No earlier reviews in this repository.</p>}
			{sessions.state === "ready" && sessions.value.length > 0 && (
				<ul className={styles.recentList}>
					{sessions.value.slice(0, shown).map((session) => (
						<li key={session.id}>
							<button type="button" className={styles.recentRow} onClick={() => go({ kind: "review", id: session.id })}>
								<span className={styles.recentName}>{sessionTitle(session)}</span>
								<span className={styles.recentMeta}>
									{isLive(session.status) ? <Badge>{statusText[session.status]}</Badge> : statusText[session.status]}
									{" · "}
									{findingsText(session.findingCount)} · {timeAgo(session.createdAt)}
								</span>
							</button>
						</li>
					))}
				</ul>
			)}
		</section>
	);
};
