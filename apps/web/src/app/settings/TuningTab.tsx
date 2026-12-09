import { type AgentId, isHostedProvider, ProviderSchema, providerDefaults, type ReviewOptions, type ReviewPlan } from "@hunkyard/domain";
import { useState } from "react";
import { Button, Combobox, type ComboboxOption, Field, Icon, Segmented, type SegmentedOption, useToast } from "../../system";
import { errorMessage } from "../api/client";
import { saveConfig } from "../api/settings-actions";
import { reviewerNames } from "../start/reviewers";
import styles from "./Settings.module.css";
import { providerLabel } from "./settings-meta";

const queueOptions: SegmentedOption<ReviewOptions["priority"]>[] = [
	{ value: "interactive", label: "Interactive" },
	{ value: "background", label: "Background" },
];

const providerOptions: ComboboxOption[] = ProviderSchema.options.map((id) => ({
	value: id,
	label: providerLabel(id),
	detail: isHostedProvider(id) ? "hosted" : "local",
}));

const ReviewerRouteRow = ({
	route,
	options,
	expanded,
	onToggle,
	onUpdate,
}: {
	route: ReviewPlan["agents"][number];
	options: ReviewOptions;
	expanded: boolean;
	onToggle: () => void;
	onUpdate: (patch: Partial<ReviewOptions>) => void;
}) => {
	const override = options.agentModels[route.id] ?? {};
	const provider = override.provider ?? route.target.provider;
	const meta = reviewerNames[route.id];
	const setOverride = (patch: Partial<typeof override>) => {
		onUpdate({ agentModels: { ...options.agentModels, [route.id]: { ...override, ...patch } } });
	};
	const setPrice = (field: "inputPerMillion" | "outputPerMillion", raw: string) => {
		const current = options.prices[route.id] ?? { inputPerMillion: 0, outputPerMillion: 0 };
		onUpdate({ prices: { ...options.prices, [route.id]: { ...current, [field]: Number(raw) } } });
	};

	return (
		<div className={styles.routeItem}>
			<button type="button" className={styles.routeHead} aria-expanded={expanded} onClick={onToggle}>
				<span className={styles.routeName}>
					<strong>{meta.name}</strong>
					<span>{meta.focus}</span>
				</span>
				<span className={styles.routeTarget}>
					<Icon name={isHostedProvider(provider) ? "cloud" : "lock"} size={12} />
					{providerLabel(provider)} · {override.model ?? route.target.model}
					<Icon name="chevronDown" size={14} />
				</span>
			</button>
			{expanded && (
				<div className={styles.routeBody}>
					<Combobox
						label="Provider"
						options={providerOptions}
						value={provider}
						onChange={(picked) => {
							const next = ProviderSchema.parse(picked);
							setOverride({ provider: next, endpoint: providerDefaults[next].endpoint });
						}}
					/>
					<Field label="Model" value={override.model ?? route.target.model} onChange={(event) => setOverride({ model: event.target.value })} />
					<Field
						label="Endpoint"
						value={override.endpoint ?? route.target.endpoint}
						onChange={(event) => setOverride({ endpoint: event.target.value })}
					/>
					{isHostedProvider(provider) && (
						<>
							<Field
								label="Input $ / 1M tokens"
								type="number"
								min={0}
								step="any"
								value={options.prices[route.id]?.inputPerMillion ?? ""}
								onChange={(event) => setPrice("inputPerMillion", event.target.value)}
							/>
							<Field
								label="Output $ / 1M tokens"
								type="number"
								min={0}
								step="any"
								value={options.prices[route.id]?.outputPerMillion ?? ""}
								onChange={(event) => setPrice("outputPerMillion", event.target.value)}
							/>
						</>
					)}
				</div>
			)}
		</div>
	);
};

/** Concurrency, retries, token/cost caps, queue priority and per-reviewer routing moved out of Start into Settings. */
export const TuningTab = ({
	initial,
	plan,
	onSaved,
}: {
	initial: ReviewOptions;
	plan: ReviewPlan | null;
	onSaved: (next: ReviewOptions) => Promise<void>;
}) => {
	const push = useToast();
	const [draft, setDraft] = useState<ReviewOptions>(initial);
	const [openRoute, setOpenRoute] = useState<AgentId | null>(null);
	const [busy, setBusy] = useState(false);

	const dirty = JSON.stringify(initial) !== JSON.stringify(draft);
	const update = (patch: Partial<ReviewOptions>) => setDraft((current) => ({ ...current, ...patch }));
	const setOptional = (key: "tokenBudget" | "maxCostUsd", raw: string) => {
		setDraft((current) => {
			if (!raw) {
				const { [key]: _removed, ...rest } = current;
				return rest;
			}
			return { ...current, [key]: Number(raw) };
		});
	};

	const save = async () => {
		setBusy(true);
		try {
			await saveConfig({ review: draft });
			await onSaved(draft);
			push({ title: "Review defaults saved" });
		} catch (cause) {
			push({ tone: "high", title: "Couldn’t save review defaults", description: errorMessage(cause, "Check the values and try again.") });
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className={styles.stack}>
			<section className={styles.section} aria-labelledby="tuning-execution-title">
				<h2 id="tuning-execution-title" className={styles.sectionTitle}>
					Execution & budgets
				</h2>
				<p className={styles.note}>These defaults apply to every new review started from this machine.</p>
				<div className={styles.tuningGrid}>
					<Field
						label="Reviewers at once"
						hint="1–8 in parallel"
						type="number"
						min={1}
						max={8}
						value={draft.concurrency}
						onChange={(event) => update({ concurrency: Number(event.target.value) })}
					/>
					<Field
						label="Retries per reviewer"
						hint="On transient errors"
						type="number"
						min={0}
						max={2}
						value={draft.retries}
						onChange={(event) => update({ retries: Number(event.target.value) })}
					/>
					<Field
						label="Token budget"
						hint={plan ? `Default ${plan.maxTokens.toLocaleString()}` : "Profile default"}
						type="number"
						min={512}
						max={4_000_000}
						placeholder="Default"
						value={draft.tokenBudget ?? ""}
						onChange={(event) => setOptional("tokenBudget", event.target.value)}
					/>
					<Field
						label="Cost cap (USD)"
						hint="Empty for no cap"
						type="number"
						min={0}
						step="any"
						placeholder="No cap"
						value={draft.maxCostUsd ?? ""}
						onChange={(event) => setOptional("maxCostUsd", event.target.value)}
					/>
				</div>
				<div className={styles.stack} style={{ gap: "var(--space-1)" }}>
					<span className={styles.groupLabel}>Queue priority</span>
					<Segmented label="Queue priority" value={draft.priority} onChange={(priority) => update({ priority })} options={queueOptions} />
				</div>
			</section>

			{plan && (
				<section className={styles.section} aria-labelledby="tuning-routing-title">
					<h2 id="tuning-routing-title" className={styles.sectionTitle}>
						Per-reviewer model routing
					</h2>
					<p className={styles.note}>Override the provider, model or pricing for individual reviewers. Leave unchanged to use your main model.</p>
					<div className={styles.routeList}>
						{plan.agents.map((route) => (
							<ReviewerRouteRow
								key={route.id}
								route={route}
								options={draft}
								expanded={openRoute === route.id}
								onToggle={() => setOpenRoute((current) => (current === route.id ? null : route.id))}
								onUpdate={update}
							/>
						))}
					</div>
				</section>
			)}

			{dirty && (
				<div className={styles.saveBar}>
					<span className={styles.saveLabel}>Unsaved review defaults</span>
					<div className={styles.actionRow}>
						<Button size="sm" variant="quiet" disabled={busy} onClick={() => setDraft(initial)}>
							Discard
						</Button>
						<Button size="sm" variant="primary" loading={busy} onClick={() => void save()}>
							Save defaults
						</Button>
					</div>
				</div>
			)}
		</div>
	);
};
