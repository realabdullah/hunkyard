import type { SessionSummary, StorageUsage } from "@hunkyard/domain";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
	Badge,
	Button,
	Dialog,
	EmptyState,
	ErrorState,
	Field,
	Icon,
	IconButton,
	LoadingState,
	Segmented,
	type SegmentedOption,
	useToast,
} from "../../system";
import { errorMessage } from "../api/client";
import { fetchStorageUsage, pruneHistory } from "../api/settings-actions";
import { findingsText, isLive, sessionTitle, statusText, timeAgo } from "../workspace/session-text";
import { useWorkspace } from "../workspace/Workspace";
import { DeleteDialog } from "./DeleteDialog";
import { ExportDialog } from "./ExportDialog";
import styles from "./History.module.css";
import { filterHistory, formatStorageBytes, type HistoryFilter } from "./history-model";

const filters: SegmentedOption<HistoryFilter>[] = [
	{ value: "all", label: "All" },
	{ value: "active", label: "Running" },
	{ value: "completed", label: "Done" },
	{ value: "failed", label: "Failed" },
	{ value: "pull-request", label: "PRs" },
];

const statusTone = (status: SessionSummary["status"]) => {
	if (status === "failed") return "high" as const;
	if (isLive(status)) return "medium" as const;
	return "neutral" as const;
};

const StorageSection = ({ onPruned }: { onPruned: () => Promise<void> }) => {
	const push = useToast();
	const [usage, setUsage] = useState<StorageUsage | null>(null);
	const [before, setBefore] = useState("");
	const [keepLatest, setKeepLatest] = useState("10");
	const [confirm, setConfirm] = useState(false);
	const [busy, setBusy] = useState(false);

	const loadUsage = useCallback(() => {
		void fetchStorageUsage().then(setUsage, () => setUsage(null));
	}, []);

	useEffect(() => {
		loadUsage();
	}, [loadUsage]);

	const runPrune = async () => {
		setBusy(true);
		try {
			const result = await pruneHistory(new Date(before).toISOString(), Number(keepLatest));
			setConfirm(false);
			setBefore("");
			push({ title: `Removed ${result.deleted} review${result.deleted === 1 ? "" : "s"}` });
			await onPruned();
			loadUsage();
		} catch (cause) {
			push({ tone: "high", title: "Couldn’t clean up history", description: errorMessage(cause, "Try again.") });
		} finally {
			setBusy(false);
		}
	};

	return (
		<section className={styles.storage} aria-labelledby="history-storage-title">
			<div className={styles.storageHead}>
				<h2 id="history-storage-title" className={styles.sectionTitle}>
					Storage & retention
				</h2>
				{usage && (
					<p className={styles.usageLine}>
						{usage.sessions} review{usage.sessions === 1 ? "" : "s"} · {usage.runs} run{usage.runs === 1 ? "" : "s"} · {usage.snapshots} snapshot
						{usage.snapshots === 1 ? "" : "s"} · {formatStorageBytes(usage.bytes)} on disk
					</p>
				)}
			</div>
			<p className={styles.note}>
				Everything stays on this machine until you delete it. Cleanup always keeps your newest reviews and skips live ones.
			</p>
			<div className={styles.retentionForm}>
				<Field label="Delete reviews created before" type="datetime-local" value={before} onChange={(event) => setBefore(event.target.value)} />
				<Field
					label="Always keep the newest"
					type="number"
					min={0}
					step={1}
					value={keepLatest}
					onChange={(event) => setKeepLatest(event.target.value)}
				/>
			</div>
			<div className={styles.retentionFooter}>
				<span className={styles.note}>Unreferenced snapshots are removed with their reviews.</span>
				<Button size="sm" variant="secondary" icon={<Icon name="trash" size={14} />} disabled={busy || !before} onClick={() => setConfirm(true)}>
					Clean up history…
				</Button>
			</div>
			{confirm && (
				<Dialog
					open
					size="sm"
					title="Clean up history?"
					onClose={() => setConfirm(false)}
					actions={
						<>
							<Button variant="secondary" disabled={busy} onClick={() => setConfirm(false)}>
								Keep history
							</Button>
							<Button variant="danger" icon={<Icon name="trash" size={14} />} loading={busy} onClick={() => void runPrune()}>
								Permanently clean up
							</Button>
						</>
					}
				>
					<p className={styles.dangerText}>
						Deletes reviews created before <strong>{new Date(before).toLocaleString()}</strong>, except the newest <strong>{keepLatest}</strong>.
						Their findings and unreferenced snapshots go too. This can’t be undone.
					</p>
				</Dialog>
			)}
		</section>
	);
};

/** Full review history with search, status filters, export, delete and local retention cleanup. */
export const HistoryView = () => {
	const { sessions, go, reload } = useWorkspace();
	const [filter, setFilter] = useState<HistoryFilter>("all");
	const [query, setQuery] = useState("");
	const [exporting, setExporting] = useState<SessionSummary | null>(null);
	const [deleting, setDeleting] = useState<SessionSummary | null>(null);

	const all = sessions.state === "ready" ? sessions.value : [];
	const visible = useMemo(() => filterHistory(all, filter, query), [all, filter, query]);

	return (
		<div className={styles.page}>
			<section className={styles.card} aria-labelledby="history-title">
				<header className={styles.head}>
					<div>
						<h1 id="history-title" className={styles.title}>
							Review history
						</h1>
						<p className={styles.subtitle}>Saved locally for this repository. Frozen snapshots and findings stay intact across reruns.</p>
					</div>
					<Button variant="primary" size="sm" icon={<Icon name="plus" size={14} />} onClick={() => go({ kind: "start" })}>
						New review
					</Button>
				</header>

				<div className={styles.controls}>
					<Field
						hideLabel
						label="Search reviews"
						type="search"
						className={styles.search}
						icon={<Icon name="search" size={14} />}
						value={query}
						placeholder="Filter by file, PR, scope or model"
						onChange={(event) => setQuery(event.target.value)}
					/>
					<Segmented label="Filter reviews" value={filter} onChange={setFilter} options={filters} />
				</div>

				{sessions.state === "loading" && <LoadingState title="Loading review history…" />}
				{sessions.state === "error" && (
					<ErrorState
						title="Couldn’t load review history"
						description={sessions.message}
						action={
							<Button size="sm" onClick={() => void reload()}>
								Try again
							</Button>
						}
					/>
				)}
				{sessions.state === "ready" && all.length === 0 && (
					<EmptyState
						title="No reviews yet"
						description="Start a review on your staged changes, branch or a pull request to build a local history."
						action={
							<Button variant="primary" size="sm" onClick={() => go({ kind: "start" })}>
								Start a review
							</Button>
						}
					/>
				)}
				{sessions.state === "ready" && all.length > 0 && visible.length === 0 && (
					<EmptyState
						title="No matching reviews"
						description="Try a different filter or clear the search query."
						action={
							<Button
								size="sm"
								onClick={() => {
									setFilter("all");
									setQuery("");
								}}
							>
								Clear filters
							</Button>
						}
					/>
				)}
				{sessions.state === "ready" && visible.length > 0 && (
					<ul className={styles.list}>
						{visible.map((session) => {
							const title = sessionTitle(session);
							const live = isLive(session.status);
							return (
								<li key={session.id} className={styles.row}>
									<button type="button" className={styles.rowOpen} onClick={() => go({ kind: "review", id: session.id })}>
										<span className={styles.rowTop}>
											<span className={styles.rowTitle}>{title}</span>
											<Badge tone={statusTone(session.status)}>{statusText[session.status]}</Badge>
										</span>
										<span className={styles.rowMeta}>
											<span>{findingsText(session.findingCount)}</span>
											<span aria-hidden="true">·</span>
											<span>
												{session.snapshot.files.length} file{session.snapshot.files.length === 1 ? "" : "s"}
											</span>
											<span aria-hidden="true">·</span>
											<span>{session.target.model}</span>
											<span aria-hidden="true">·</span>
											<time dateTime={session.createdAt} title={new Date(session.createdAt).toLocaleString()}>
												{timeAgo(session.createdAt)}
											</time>
										</span>
									</button>
									<div className={styles.rowActions}>
										<IconButton icon="download" label={`Export ${title}`} size="sm" onClick={() => setExporting(session)} />
										<IconButton icon="trash" label={`Delete ${title}`} size="sm" disabled={live} onClick={() => setDeleting(session)} />
									</div>
								</li>
							);
						})}
					</ul>
				)}
			</section>

			<StorageSection onPruned={reload} />

			{exporting && <ExportDialog sessionId={exporting.id} title={sessionTitle(exporting)} onClose={() => setExporting(null)} />}
			{deleting && (
				<DeleteDialog
					sessionId={deleting.id}
					revision={deleting.revision}
					title={sessionTitle(deleting)}
					onClose={() => setDeleting(null)}
					onDeleted={() => {
						setDeleting(null);
						void reload();
					}}
				/>
			)}
		</div>
	);
};
