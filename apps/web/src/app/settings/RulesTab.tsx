import type { PolicyResponse } from "@hunkyard/domain";
import { useCallback, useEffect, useState } from "react";
import { Badge, Button, EmptyState, ErrorState, Field, IconButton, LoadingState, useToast } from "../../system";
import { errorMessage } from "../api/client";
import { fetchPolicy, saveConfig } from "../api/settings-actions";
import styles from "./Settings.module.css";

/** Active repository rules, user-level rules editor and the learned-rules section. */
export const RulesTab = () => {
	const push = useToast();
	const [data, setData] = useState<PolicyResponse | null>(null);
	const [error, setError] = useState("");
	const [loading, setLoading] = useState(true);
	const [rules, setRules] = useState<{ id: string; text: string }[]>([]);
	const [draftRule, setDraftRule] = useState("");
	const [busy, setBusy] = useState(false);

	const load = useCallback(async () => {
		setLoading(true);
		setError("");
		try {
			const response = await fetchPolicy();
			setData(response);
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
	if (!data) return null;

	const { policy } = data;

	return (
		<div className={styles.stack}>
			<section className={styles.section} aria-labelledby="rules-repo-title">
				<h2 id="rules-repo-title" className={styles.sectionTitle}>
					Repository rules
				</h2>
				<p className={styles.note}>
					Discovered from this repository in precedence order. Later sources win, followed by project config and your personal rules.
				</p>
				{policy.sources.length === 0 ? (
					<p className={styles.note}>No repository rule files detected (such as AGENTS.md, CLAUDE.md, or Cursor rules).</p>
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
				<p className={styles.note}>Saved in your user config outside this repository and applied to every review.</p>
				{rules.length > 0 && (
					<ul className={styles.ruleList}>
						{rules.map((rule) => (
							<li key={rule.id} className={styles.ruleRow}>
								<span>{rule.text}</span>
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

			<section className={styles.section} aria-labelledby="rules-learned-title">
				<h2 id="rules-learned-title" className={styles.sectionTitle}>
					Learned rules
				</h2>
				<EmptyState
					title="No learned rules for this repository"
					description="Rules learned from your dismissed findings appear here so reviewers stop repeating patterns you have already ruled out."
				/>
			</section>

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
