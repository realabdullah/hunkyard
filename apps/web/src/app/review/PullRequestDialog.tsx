import type { AgentId, Finding, FindingStatus, Interaction, Publication, PullRequestContext, ReviewOptions, ReviewSession } from "@hunkyard/domain";
import { useState } from "react";
import { Badge, Button, Dialog, Icon, Segmented, Switch, type TabItem, Tabs, useToast } from "../../system";
import { errorMessage } from "../api/client";
import { fetchInteraction } from "../api/endpoints";
import { previewPublication, publishPublication, refreshPullRequest } from "../api/settings-actions";
import { buildReviewOptions, modeOf, type ReviewerMode, ReviewerPicker, selectedSpecialistsOf } from "../start/ReviewerPicker";
import { isLive, timeAgo } from "../workspace/session-text";
import { runIdOf } from "./model/findings";
import styles from "./PullRequest.module.css";

type AuthorFilter = "all" | "people" | "bots";
type Check = PullRequestContext["checks"][number];

const isBot = (author: string) => /\[bot\]$|bot$/i.test(author);

const checkTone = (check: Check): "pass" | "fail" | "pending" => {
	if (check.conclusion === "success" || check.conclusion === "neutral" || check.conclusion === "skipped") return "pass";
	if (
		check.conclusion === "failure" ||
		check.conclusion === "timed_out" ||
		check.conclusion === "cancelled" ||
		check.conclusion === "action_required"
	) {
		return "fail";
	}
	return "pending";
};

const severityTone = (severity: Finding["severity"]) => {
	if (severity === "critical" || severity === "high" || severity === "major") return "high" as const;
	if (severity === "medium") return "medium" as const;
	return "low" as const;
};

const shortSha = (sha: string) => sha.slice(0, 7);

const PublishTab = ({
	session,
	interaction,
	statusOf,
	consent,
	onChanged,
}: {
	session: ReviewSession;
	interaction: Interaction;
	statusOf: (finding: Finding) => FindingStatus;
	consent: boolean;
	onChanged: () => Promise<void>;
}) => {
	const push = useToast();
	const [selected, setSelected] = useState<string[]>([]);
	const [preview, setPreview] = useState<Publication | null>(null);
	const [busy, setBusy] = useState(false);

	const publishable = session.findings.filter((finding) => !["fixed", "dismissed", "stale"].includes(statusOf(finding)));
	const published = interaction.publications.filter((entry) => entry.runId === runIdOf(session));

	const toggle = (id: string, checked: boolean) => {
		setPreview(null);
		setSelected((current) => (checked ? [...current, id] : current.filter((item) => item !== id)));
	};

	const buildPreview = async () => {
		setBusy(true);
		try {
			setPreview(await previewPublication(session.id, session.runId, selected));
			await onChanged();
		} catch (cause) {
			push({ tone: "high", title: "Couldn’t preview comment", description: errorMessage(cause, "Try again.") });
		} finally {
			setBusy(false);
		}
	};

	const publish = async (target: Publication) => {
		setBusy(true);
		try {
			await publishPublication(session.id, target.id);
			push({ title: "Published comment to GitHub" });
		} catch (cause) {
			push({ tone: "high", title: "Couldn’t publish comment", description: errorMessage(cause, "Try again.") });
		} finally {
			try {
				const saved = await fetchInteraction(session.id);
				setPreview(saved.publications.find((entry) => entry.id === target.id) ?? target);
				await onChanged();
			} finally {
				setBusy(false);
			}
		}
	};

	return (
		<div className={styles.list}>
			<p className={styles.syncNote}>
				Pick findings to post as one timeline comment with exact source links. You will see the exact text first. No approval or inline review is
				submitted.
			</p>
			{publishable.length === 0 ? (
				<p className={styles.empty}>No open findings to post.</p>
			) : (
				<div className={styles.pickList}>
					{publishable.map((finding) => (
						<label key={finding.id} className={styles.pickRow}>
							<input
								type="checkbox"
								checked={selected.includes(finding.id)}
								disabled={busy}
								onChange={(event) => toggle(finding.id, event.target.checked)}
							/>
							<Badge tone={severityTone(finding.severity)}>{finding.severity}</Badge>
							<span>{finding.title}</span>
							<span className={styles.pickStatus}>{statusOf(finding)}</span>
						</label>
					))}
				</div>
			)}
			<div>
				<Button size="sm" variant="secondary" disabled={busy || selected.length === 0} onClick={() => void buildPreview()}>
					Preview comment{selected.length ? ` · ${selected.length}` : ""}
				</Button>
			</div>
			{preview && (
				<div className={styles.previewBox}>
					<div className={styles.meta}>
						<strong>
							{preview.repository} #{preview.number}
						</strong>
						<Badge tone={preview.status === "published" ? "private" : "neutral"}>{preview.status}</Badge>
					</div>
					<pre className={styles.previewCode}>{preview.body}</pre>
					{preview.url ? (
						<a href={preview.url} target="_blank" rel="noreferrer" className={styles.inlineLink}>
							Open published comment ↗
						</a>
					) : (
						<div className={styles.syncActions}>
							<Button size="sm" variant="primary" disabled={busy || !consent} loading={busy} onClick={() => void publish(preview)}>
								{preview.status === "preview" ? "Publish this exact comment" : "Check for publication receipt"}
							</Button>
							{!consent && <span className={styles.empty}>Turn on “Allow GitHub requests” above to publish.</span>}
						</div>
					)}
				</div>
			)}
			{published.length > 0 && (
				<div className={styles.list}>
					{published.map((entry) => (
						<div key={entry.id} className={styles.meta}>
							<Badge tone={entry.status === "published" ? "private" : "neutral"}>{entry.status}</Badge>
							{entry.url ? (
								<a href={entry.url} target="_blank" rel="noreferrer" className={styles.inlineLink}>
									Open comment ↗
								</a>
							) : (
								<button type="button" className={styles.inlineLink} onClick={() => setPreview(entry)}>
									Reopen preview
								</button>
							)}
						</div>
					))}
				</div>
			)}
		</div>
	);
};

const DiscussionTab = ({ comments, headChanged }: { comments: PullRequestContext["comments"]; headChanged: boolean }) => {
	const [who, setWho] = useState<AuthorFilter>("all");
	if (comments.length === 0) return <p className={styles.empty}>No comments on this pull request yet.</p>;
	const bots = comments.filter((entry) => isBot(entry.author)).length;
	const shown = comments.filter((entry) => (who === "all" ? true : who === "bots" ? isBot(entry.author) : !isBot(entry.author)));
	return (
		<div className={styles.list}>
			{bots > 0 && bots < comments.length && (
				<Segmented
					label="Comment authors"
					value={who}
					onChange={setWho}
					options={[
						{ value: "all", label: `All ${comments.length}` },
						{ value: "people", label: `People ${comments.length - bots}` },
						{ value: "bots", label: `Bots ${bots}` },
					]}
				/>
			)}
			{shown.map((entry) => {
				const outdated = entry.outdated || (entry.kind === "inline" && headChanged);
				const name = entry.author.replace(/\[bot\]$/i, "");
				return (
					<article key={`${entry.kind}:${entry.id}`} className={styles.comment}>
						<div className={styles.commentHead}>
							<strong>{name}</strong>
							{isBot(entry.author) && <Badge tone="neutral">bot</Badge>}
							<span>{entry.kind === "inline" ? "on code" : entry.kind === "review" ? "reviewed" : "commented"}</span>
							{outdated && <Badge tone="neutral">outdated</Badge>}
							<a href={entry.url} target="_blank" rel="noreferrer" className={styles.commentLink} aria-label={`Open ${name}’s comment on GitHub`}>
								<Icon name="external" size={12} />
							</a>
						</div>
						{entry.path && (
							<code className={styles.code}>
								{entry.path}
								{entry.line ? `:${entry.line}` : ""}
							</code>
						)}
						<p className={styles.body}>{entry.body.trim() || "No comment body."}</p>
					</article>
				);
			})}
		</div>
	);
};

const checkBadgeTone = { fail: "high", pending: "medium", pass: "private" } as const;

const ChecksTab = ({ checks }: { checks: PullRequestContext["checks"] }) => {
	if (checks.length === 0) return <p className={styles.empty}>No checks reported.</p>;
	const rank = { fail: 0, pending: 1, pass: 2 };
	const sorted = [...checks].sort((a, b) => rank[checkTone(a)] - rank[checkTone(b)]);
	return (
		<ul className={styles.list}>
			{sorted.map((entry) => {
				const tone = checkTone(entry);
				return (
					<li key={`${entry.name}:${entry.url ?? entry.state}:${entry.conclusion ?? ""}`} className={styles.checkRow}>
						<span className={styles.checkName}>
							<Badge tone={checkBadgeTone[tone]}>{tone}</Badge>
							{entry.url ? (
								<a href={entry.url} target="_blank" rel="noreferrer">
									{entry.name}
								</a>
							) : (
								<span>{entry.name}</span>
							)}
						</span>
						<span className={styles.checkState}>{(entry.conclusion ?? entry.state).replace(/_/g, " ").toLowerCase()}</span>
					</li>
				);
			})}
		</ul>
	);
};

const PullRequestHeader = ({ pr }: { pr: PullRequestContext }) => {
	const tones = pr.checks.map(checkTone);
	const pass = tones.filter((tone) => tone === "pass").length;
	const fail = tones.filter((tone) => tone === "fail").length;
	const pending = tones.filter((tone) => tone === "pending").length;
	return (
		<div className={styles.head}>
			<a href={pr.url} target="_blank" rel="noreferrer" className={styles.repoLink}>
				{pr.repository} #{pr.number}
				<Icon name="external" size={12} />
			</a>
			<div className={styles.meta}>
				<Badge tone={pr.state === "open" ? "private" : "neutral"}>{pr.state === "open" ? "Open" : "Closed"}</Badge>
				<code className={styles.code}>
					{shortSha(pr.headSha)} → {shortSha(pr.baseSha)}
				</code>
				<span>{pr.comments.length} comments</span>
				{pr.checks.length > 0 && (
					<span>
						Checks: {pass} passed{fail > 0 ? `, ${fail} failed` : ""}
						{pending > 0 ? `, ${pending} pending` : ""}
					</span>
				)}
			</div>
		</div>
	);
};

const RefreshPanel = ({
	session,
	busy,
	onCancel,
	onConfirm,
}: {
	session: ReviewSession;
	busy: boolean;
	onCancel: () => void;
	onConfirm: (review: ReviewOptions) => Promise<void>;
}) => {
	const currentOptions = session.plan?.options;
	const planned = session.plan?.agents.map((route) => route.id);
	const [mode, setMode] = useState<ReviewerMode>(() => modeOf(currentOptions));
	const [selected, setSelected] = useState<Set<AgentId>>(() => new Set(selectedSpecialistsOf(currentOptions, planned)));
	const [verify, setVerify] = useState(currentOptions?.verify ?? true);

	const toggle = (id: AgentId) => {
		setSelected((current) => {
			const next = new Set(current);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	};
	const emptyCustom = mode === "custom" && selected.size === 0;
	return (
		<div className={styles.list}>
			<ReviewerPicker mode={mode} setMode={setMode} selected={selected} toggle={toggle} verify={verify} setVerify={setVerify} />
			<div className={styles.syncActions}>
				<Button size="sm" variant="quiet" disabled={busy} onClick={onCancel}>
					Cancel
				</Button>
				<Button
					size="sm"
					variant="primary"
					icon={<Icon name="refresh" size={14} />}
					loading={busy}
					disabled={busy || emptyCustom}
					onClick={() => void onConfirm(buildReviewOptions(currentOptions, mode, selected, verify))}
				>
					Start refresh & review
				</Button>
			</div>
		</div>
	);
};

/** Pull request context, remote refresh and consent-gated GitHub comment publishing. */
export const PullRequestDialog = ({
	session,
	latest,
	historical,
	interaction,
	statusOf,
	onClose,
	onChanged,
}: {
	session: ReviewSession;
	latest: ReviewSession;
	historical: boolean;
	interaction: Interaction;
	statusOf: (finding: Finding) => FindingStatus;
	onClose: () => void;
	onChanged: () => Promise<void>;
}) => {
	const push = useToast();
	const [consent, setConsent] = useState(false);
	const [pickingRefresh, setPickingRefresh] = useState(false);
	const [tab, setTab] = useState<string>("overview");
	const [busy, setBusy] = useState(false);
	const pr = session.snapshot.pullRequest;
	if (!pr) return null;

	const headChanged = pr.headSha !== latest.snapshot.pullRequest?.headSha;
	const canPost = !historical && session.status === "completed";
	const activeTab = tab === "post" && !canPost ? "overview" : tab;

	const tabs: TabItem[] = [
		{ id: "overview", label: "Overview", panel: <p className={styles.body}>{pr.body.trim() || "No description."}</p> },
		{
			id: "discussion",
			label: "Discussion",
			count: pr.comments.length,
			panel: <DiscussionTab comments={pr.comments} headChanged={headChanged} />,
		},
		{ id: "checks", label: "Checks", count: pr.checks.length, panel: <ChecksTab checks={pr.checks} /> },
		...(canPost
			? [
					{
						id: "post",
						label: "Publish",
						panel: <PublishTab session={session} interaction={interaction} statusOf={statusOf} consent={consent} onChanged={onChanged} />,
					},
				]
			: []),
	];

	const refresh = async (review: ReviewOptions) => {
		setBusy(true);
		try {
			await refreshPullRequest(session.id, latest.revision, review);
			push({ title: "Pull request refreshed", description: "Reviewing the new snapshot." });
			await onChanged();
			onClose();
		} catch (cause) {
			push({ tone: "high", title: "Couldn’t refresh pull request", description: errorMessage(cause, "Try again.") });
		} finally {
			setBusy(false);
		}
	};

	return (
		<Dialog open size="lg" title={`#${pr.number} ${pr.title}`} onClose={onClose}>
			<div className={styles.root}>
				<PullRequestHeader pr={pr} />

				<div className={styles.sync}>
					<p className={styles.syncNote}>
						Saved copy from <time dateTime={pr.fetchedAt}>{timeAgo(pr.fetchedAt)}</time>. Refresh to pull remote changes; required checks and reviews
						still happen on GitHub.
					</p>
					<div className={styles.syncActions}>
						<Switch
							checked={consent}
							disabled={busy || historical}
							onChange={(event) => setConsent(event.target.checked)}
							label="Allow GitHub requests"
						/>
						<Button
							size="sm"
							variant="secondary"
							icon={<Icon name="refresh" size={14} />}
							loading={busy}
							disabled={!consent || historical || isLive(latest.status)}
							aria-expanded={pickingRefresh}
							onClick={() => setPickingRefresh((open) => !open)}
						>
							Refresh & review again…
						</Button>
					</div>
					{pickingRefresh && consent && <RefreshPanel session={latest} busy={busy} onCancel={() => setPickingRefresh(false)} onConfirm={refresh} />}
				</div>

				{headChanged && <p className={styles.warn}>This run saw an older pull request head, so inline comments may be outdated.</p>}

				<Tabs label="Pull request sections" value={activeTab} onChange={setTab} items={tabs} />
			</div>
		</Dialog>
	);
};
