import type { DismissReason, LearnedRuleAction, LearnedRulesResponse, PolicyResponse } from "@hunkyard/domain";
import { useCallback, useEffect, useState } from "react";
import { Badge, Button, EmptyState, ErrorState, Field, Icon, IconButton, LoadingState, useToast } from "../../system";
import { errorMessage } from "../api/client";
import { decideLearnedRule, fetchLearnedRules, fetchPolicy, saveConfig } from "../api/settings-actions";
import styles from "./Settings.module.css";

const reasonLabels: Record<DismissReason, string> = {
	"false-positive": "wrong",
	preference: "not our style",
	"accepted-risk": "accepted risk",
	duplicate: "duplicate",
	"out-of-scope": "out of scope",
};

const LearnedRulesSection = ({
	learned,
	busyId,
	onAction,
}: {
	learned: LearnedRulesResponse;
	busyId: string | null;
	onAction: (action: LearnedRuleAction, successTitle: string) => void;
}) => {
	const hasAny = learned.suggestions.length > 0 || learned.approved.length > 0;
	return (
		<section className={styles.section} aria-labelledby="rules-learned-title">
			<h2 id="rules-learned-title" className={styles.sectionTitle}>
				Learned rules
			</h2>
			<p className={styles.note}>
				Suggested from findings you dismiss repeatedly. Approved rules are saved locally in <code className={styles.code}>.hunkyard/review.md</code>{" "}
				and apply to future reviews.
			</p>
			{learned.sourceDisabled && (
				<p className={styles.notice} data-tone="warn">
					<Icon name="alert" size={16} />
					<span>
						<code className={styles.code}>.hunkyard/review.md</code> is turned off by <code className={styles.code}>instructionSources</code> in{" "}
						<code className={styles.code}>.hunkyard/config.json</code>.
					</span>
				</p>
			)}
			{!hasAny && (
				<EmptyState
					title="No learned rules for this repository"
					description="When you dismiss the same pattern twice or more, suggestions appear here for your approval before affecting future reviews."
				/>
			)}
			{learned.suggestions.length > 0 && (
				<>
					<span className={styles.groupLabel}>Suggested for approval</span>
					<ul className={styles.ruleList}>
						{learned.suggestions.map((suggestion) => (
							<li key={suggestion.id} className={styles.learnedRow}>
								<div className={styles.learnedCopy}>
									<span>{suggestion.text}</span>
									<span className={styles.learnedMeta}>
										Dismissed {suggestion.count}× as {reasonLabels[suggestion.reason]} · {suggestion.scope}
									</span>
								</div>
								<div className={styles.actionRow}>
									<Button
										size="sm"
										variant="secondary"
										loading={busyId === suggestion.id}
										disabled={busyId !== null}
										onClick={() =>
											onAction({ action: "approve", id: suggestion.id, text: suggestion.text, consent: true }, "Rule added to .hunkyard/review.md")
										}
									>
										Approve
									</Button>
									<IconButton
										icon="close"
										label="Dismiss suggestion"
										size="sm"
										disabled={busyId !== null}
										onClick={() => onAction({ action: "dismiss", id: suggestion.id, count: suggestion.count }, "Suggestion dismissed")}
									/>
								</div>
							</li>
						))}
					</ul>
				</>
			)}
			{learned.approved.length > 0 && (
				<>
					<span className={styles.groupLabel}>
						Approved in <code className={styles.code}>.hunkyard/review.md</code>
					</span>
					<ul className={styles.ruleList}>
						{learned.approved.map((rule) => (
							<li key={rule.id} className={styles.ruleRow}>
								<span className={styles.ruleText}>{rule.text}</span>
								<IconButton
									icon="trash"
									label="Remove learned rule"
									size="sm"
									disabled={busyId !== null}
									onClick={() => onAction({ action: "remove", id: rule.id, text: rule.text }, "Learned rule removed")}
								/>
							</li>
						))}
					</ul>
				</>
			)}
		</section>
	);
};

/** active repository rules, user-level rules editor and the approval-gated learned-rules section. */
export const RulesTab = () => {
	const push = useToast();
	const [data, setData] = useState<PolicyResponse | null>(null);
	const [learned, setLearned] = useState<LearnedRulesResponse | null>(null);
	const [error, setError] = useState("");
	const [loading, setLoading] = useState(true);
	const [rules, setRules] = useState<{ id: string; text: string }[]>([]);
	const [draftRule, setDraftRule] = useState("");
	const [busy, setBusy] = useState(false);
	const [learnedBusyId, setLearnedBusyId] = useState<string | null>(null);

	const load = useCallback(async () => {
		setLoading(true);
		setError("");
		try {
			const [response, learnedResponse] = await Promise.all([fetchPolicy(), fetchLearnedRules()]);
			setData(response);
			setLearned(learnedResponse);
			setRules(response.userRules.map((text) => ({ id: crypto.randomUUID(), text })));
		} catch (cause) {
			setError(errorMessage(cause, "Couldn’t load repository rules."));
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void load();
	}, [load]);

	const ruleTexts = rules.map((entry) => entry.text);
	const dirty = data !== null && JSON.stringify(data.userRules) !== JSON.stringify(ruleTexts);

	const addRule = () => {
		const trimmed = draftRule.trim();
		if (!trimmed) return;
		setRules((current) => [...current, { id: crypto.randomUUID(), text: trimmed }]);
		setDraftRule("");
	};

	const saveRules = async () => {
		setBusy(true);
		try {
			await saveConfig({ rules: ruleTexts });
			await load();
			push({ title: "Personal rules saved" });
		} catch (cause) {
			push({ tone: "high", title: "Couldn’t save rules", description: errorMessage(cause, "Try again.") });
		} finally {
			setBusy(false);
		}
	};

	const runLearnedAction = async (action: LearnedRuleAction, successTitle: string) => {
		setLearnedBusyId(action.id);
		try {
			const nextLearned = await decideLearnedRule(action);
			setLearned(nextLearned);
			setData(await fetchPolicy());
			push({ title: successTitle });
		} catch (cause) {
			push({ tone: "high", title: "Couldn’t update learned rules", description: errorMessage(cause, "Try again.") });
		} finally {
			setLearnedBusyId(null);
		}
	};

	if (loading) return <LoadingState title="Loading repository rules…" />;
	if (error) {
		return (
			<ErrorState
				title="Couldn’t load rules"
				description={error}
				action={
					<Button size="sm" onClick={() => void load()}>
						Try again
					</Button>
				}
			/>
		);
	}
	if (!data || !learned) return null;

	const { policy } = data;

	return (
		<div className={styles.stack}>
			<section className={styles.section} aria-labelledby="rules-repo-title">
				<h2 id="rules-repo-title" className={styles.sectionTitle}>
					Repository rules
				</h2>
				<p className={styles.note}>
					Loaded automatically from this project. Later files take priority, followed by project config and your personal rules.
				</p>
				{policy.sources.length === 0 ? (
					<p className={styles.note}>No rule files found in this project yet (such as AGENTS.md, CLAUDE.md, or Cursor rules).</p>
				) : (
					<ol className={styles.ruleList} aria-label="Rule sources, lowest to highest precedence">
						{policy.sources.map((source) => (
							<li key={source.path} className={styles.ruleRow}>
								<code className={styles.code}>{source.path}</code>
								{source.truncated && <Badge tone="medium">truncated</Badge>}
							</li>
						))}
					</ol>
				)}
				{policy.exclusions.length > 0 && (
					<p className={styles.note}>
						Excluded paths: <code className={styles.code}>{policy.exclusions.join(", ")}</code>
					</p>
				)}
				{policy.conflicts?.map((conflict) => (
					<p key={conflict.path} className={styles.notice} data-tone="warn">
						<span>
							<code className={styles.code}>{conflict.path}</code>: {conflict.sources.join(" → ")}. {conflict.resolution}
						</span>
					</p>
				))}
				{policy.instructions.length > 0 && (
					<details className={styles.disclosure}>
						<summary>
							<span className={styles.groupLabel}>Effective instructions ({policy.instructions.length})</span>
						</summary>
						<div className={styles.stack} style={{ gap: "var(--space-2)" }}>
							{policy.instructions.map((text) => (
								<pre key={text} className={styles.instructionBlock}>
									{text}
								</pre>
							))}
						</div>
					</details>
				)}
			</section>

			<section className={styles.section} aria-labelledby="rules-user-title">
				<h2 id="rules-user-title" className={styles.sectionTitle}>
					Personal rules
				</h2>
				<p className={styles.note}>Applies to all your reviews on this machine.</p>
				{rules.length > 0 && (
					<ul className={styles.ruleList}>
						{rules.map((rule) => (
							<li key={rule.id} className={styles.ruleRow}>
								<span className={styles.ruleText}>{rule.text}</span>
								<IconButton
									icon="trash"
									label="Remove rule"
									size="sm"
									onClick={() => setRules((current) => current.filter((entry) => entry.id !== rule.id))}
								/>
							</li>
						))}
					</ul>
				)}
				<div className={styles.ruleAdd}>
					<Field
						label="Add a rule"
						value={draftRule}
						placeholder="e.g. Flag missing error handling on network calls"
						onChange={(event) => setDraftRule(event.target.value)}
						onKeyDown={(event) => {
							if (event.key === "Enter") {
								event.preventDefault();
								addRule();
							}
						}}
					/>
					<Button size="sm" variant="secondary" disabled={!draftRule.trim()} onClick={addRule}>
						Add
					</Button>
				</div>
			</section>

			<LearnedRulesSection learned={learned} busyId={learnedBusyId} onAction={(action, title) => void runLearnedAction(action, title)} />

			{dirty && (
				<div className={styles.saveBar}>
					<span className={styles.saveLabel}>Unsaved personal rules</span>
					<div className={styles.actionRow}>
						<Button
							size="sm"
							variant="quiet"
							disabled={busy}
							onClick={() => setRules(data.userRules.map((text) => ({ id: crypto.randomUUID(), text })))}
						>
							Discard
						</Button>
						<Button size="sm" variant="primary" loading={busy} onClick={() => void saveRules()}>
							Save rules
						</Button>
					</div>
				</div>
			)}
		</div>
	);
};
