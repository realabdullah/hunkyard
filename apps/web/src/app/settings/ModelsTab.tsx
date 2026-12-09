import { isAgentCliProvider, isHostedProvider, type ModelTarget, type Provider, ProviderSchema, providerDefaults } from "@hunkyard/domain";
import { useState } from "react";
import { Badge, Button, Field, Icon, Segmented, type SegmentedOption, useToast } from "../../system";
import { errorMessage } from "../api/client";
import { probeModel, probeModelCapabilities, saveConfig } from "../api/settings-actions";
import { ModelPicker } from "./ModelPicker";
import { SecretSection } from "./SecretSection";
import styles from "./Settings.module.css";
import { cliConsentNotes, cliLoginHelp, type ModelDraft, modelTuningFields, providerBlurbs, providerLabel } from "./settings-meta";

type ProbeBanner = { tone: "ok" | "warn" | "error"; text: string };

const localProviders = ProviderSchema.options.filter((id) => !isHostedProvider(id));
const hostedProviders = ProviderSchema.options.filter((id) => isHostedProvider(id));

const structuredOptions = (provider: Provider): SegmentedOption<"json" | "schema" | "text">[] => [
	{ value: "json", label: "JSON mode" },
	{ value: "schema", label: "JSON schema", disabled: provider === "deepseek" },
	{ value: "text", label: "Plain text" },
];

const ProviderGroup = ({
	title,
	icon,
	providers,
	selected,
	disabled,
	onPick,
}: {
	title: string;
	icon: "lock" | "cloud";
	providers: readonly Provider[];
	selected: Provider;
	disabled: boolean;
	onPick: (provider: Provider) => void;
}) => (
	<div className={styles.stack} style={{ gap: "var(--space-2)" }}>
		<span className={styles.groupLabel}>
			<Icon name={icon} size={13} /> {title}
		</span>
		<div className={styles.providerGrid}>
			{providers.map((id) => {
				const active = selected === id;
				const locked = disabled && !active;
				return (
					<button key={id} type="button" className={styles.providerCard} aria-pressed={active} disabled={locked} onClick={() => onPick(id)}>
						<span className={styles.providerName}>
							{providerLabel(id)}
							{active && <Icon name="check" size={14} />}
						</span>
						<span className={styles.providerBlurb}>{providerBlurbs[id]}</span>
					</button>
				);
			})}
		</div>
	</div>
);

const FineTuningSection = ({ draft, viaCli, set }: { draft: ModelDraft; viaCli: boolean; set: (patch: Partial<ModelDraft>) => void }) => (
	<section className={styles.section}>
		<details className={styles.disclosure}>
			<summary>
				<span className={styles.sectionTitle}>Fine tuning</span>
				<span className={styles.note}>Structured output, temperature, budgets, timeouts</span>
			</summary>
			<div className={styles.stack} style={{ gap: "var(--space-3)" }}>
				<div className={styles.stack} style={{ gap: "var(--space-1)" }}>
					<span className={styles.groupLabel}>Structured output</span>
					<Segmented
						label="Structured output"
						value={draft.structuredOutput ?? "json"}
						onChange={(value) => set({ structuredOutput: value })}
						options={structuredOptions(draft.provider)}
					/>
				</div>
				<div className={styles.tuningGrid}>
					{modelTuningFields.map((field) => (
						<Field
							key={field.key}
							label={field.label}
							type="number"
							min={field.min}
							max={field.max}
							step={field.step}
							value={draft[field.key] ?? field.fallback}
							onChange={(event) => set({ [field.key]: Number(event.target.value) })}
						/>
					))}
				</div>
				{viaCli && (
					<p className={styles.notice}>
						{providerLabel(draft.provider)} ignores temperature, top P and the output-token limit. Budgets and the timeout still apply.
					</p>
				)}
				<p className={styles.note}>
					Budgets use a conservative UTF-8 byte bound. Source is never silently truncated; one repair request may use the remaining budget.
				</p>
			</div>
		</details>
	</section>
);

/** Privacy mode, model/provider selection, hosted consent, probes, secrets and model fine-tuning. */
export const ModelsTab = ({ target, onSaved }: { target: ModelTarget; onSaved: () => Promise<void> }) => {
	const push = useToast();
	const [draft, setDraft] = useState<ModelDraft>({ ...target, allowCloud: target.cloudConsent });
	const [probe, setProbe] = useState<ProbeBanner | null>(null);
	const [busy, setBusy] = useState(false);

	const set = (patch: Partial<ModelDraft>) => setDraft((current) => ({ ...current, ...patch }));
	const hosted = isHostedProvider(draft.provider);
	const viaCli = isAgentCliProvider(draft.provider);
	const localOnly = draft.privacy === "local-only";
	const dirty = JSON.stringify({ ...target, allowCloud: target.cloudConsent }) !== JSON.stringify(draft);

	const pickProvider = (provider: Provider) => {
		set({
			provider,
			endpoint: providerDefaults[provider].endpoint,
			model: providerDefaults[provider].model,
			allowCloud: false,
			structuredOutput: "json",
		});
	};

	const save = async () => {
		setBusy(true);
		try {
			const { allowCloud, cloudConsent: _c, approvedHostedOrigins: _o, repository: _r, ...model } = draft;
			await saveConfig({ model, allowCloud });
			await onSaved();
			push({ title: "Settings saved", description: "Nothing has been sent anywhere." });
		} catch (cause) {
			push({ tone: "high", title: "Couldn’t save settings", description: errorMessage(cause, "Check the fields and try again.") });
		} finally {
			setBusy(false);
		}
	};

	const runTest = async (capabilities: boolean) => {
		setBusy(true);
		setProbe(null);
		try {
			const result = capabilities ? await probeModelCapabilities() : await probeModel();
			if (result.ready) {
				setProbe({
					tone: "ok",
					text: capabilities
						? `Structured output: ${result.structuredOutput ?? "verified"}. ${result.limitation ?? ""}`.trim()
						: "Connected — the model is ready.",
				});
			} else {
				setProbe({
					tone: "warn",
					text: (viaCli && cliLoginHelp[draft.provider]) || "The endpoint answered, but this model isn’t listed there.",
				});
			}
		} catch (cause) {
			setProbe({ tone: "error", text: errorMessage(cause, "Connection test failed.") });
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className={styles.stack}>
			<section className={styles.section} aria-labelledby="settings-privacy-title">
				<h2 id="settings-privacy-title" className={styles.sectionTitle}>
					Privacy
				</h2>
				<fieldset className={styles.privacyGrid} aria-label="Privacy mode">
					<label className={styles.privacyOption} data-selected={localOnly || undefined}>
						<input type="radio" name="privacy-mode" className="visually-hidden" checked={localOnly} onChange={() => set({ privacy: "local-only" })} />
						<span className={styles.privacyHead}>
							<Icon name="lock" size={16} className={styles.privacyLocal} />
							Local only
						</span>
						<span className={styles.privacyDesc}>Hosted requests and GitHub access are technically blocked. Code never leaves this machine.</span>
					</label>
					<label className={styles.privacyOption} data-selected={!localOnly || undefined}>
						<input
							type="radio"
							name="privacy-mode"
							className="visually-hidden"
							checked={!localOnly}
							onChange={() => set({ privacy: "cloud-allowed" })}
						/>
						<span className={styles.privacyHead}>
							<Icon name="cloud" size={16} className={styles.privacyCloud} />
							Cloud allowed
						</span>
						<span className={styles.privacyDesc}>Hosted models and GitHub can be used, only with explicit consent for this repository.</span>
					</label>
				</fieldset>
				<p className={styles.note}>Known secret patterns are redacted before any inference. No telemetry, no silent cloud fallback.</p>
			</section>

			<section className={styles.section} aria-labelledby="settings-model-title">
				<h2 id="settings-model-title" className={styles.sectionTitle}>
					Model & provider
				</h2>
				<ProviderGroup
					title="Runs on this machine"
					icon="lock"
					providers={localProviders}
					selected={draft.provider}
					disabled={false}
					onPick={pickProvider}
				/>
				<ProviderGroup title="Hosted" icon="cloud" providers={hostedProviders} selected={draft.provider} disabled={localOnly} onPick={pickProvider} />
				{localOnly && (
					<p className={styles.note}>Hosted providers are locked while Local only is active. Switch to Cloud allowed above to pick one.</p>
				)}

				<div className={styles.fieldsRow}>
					<ModelPicker provider={draft.provider} endpoint={draft.endpoint} model={draft.model} onChange={(model) => set({ model })} />
					<Field
						label="Endpoint"
						hint={hosted ? "Fixed HTTPS origin for this provider." : "Must be a loopback address."}
						value={draft.endpoint}
						onChange={(event) => set({ endpoint: event.target.value, allowCloud: false })}
					/>
				</div>

				{hosted && (
					<label className={styles.consent}>
						<input type="checkbox" checked={draft.allowCloud} onChange={(event) => set({ allowCloud: event.target.checked })} />
						<span>
							I authorize this repository’s selected Git diff, related source context and advisory rules to be sent to{" "}
							<strong>{providerLabel(draft.provider)}</strong> at <code className={styles.code}>{draft.endpoint}</code> when cloud mode is on.
							{draft.provider === "agentrouter" && " AgentRouter forwards requests to its upstream model providers."}
							{viaCli && cliConsentNotes[draft.provider]}
						</span>
					</label>
				)}

				{hosted && localOnly && (
					<p className={styles.notice} data-tone="warn" role="status">
						<Icon name="lock" size={14} />
						<span>You picked a hosted model while privacy is Local only. Reviews will be blocked until you switch to Cloud allowed.</span>
					</p>
				)}

				<div className={styles.actionRow}>
					<Button size="sm" variant="secondary" disabled={busy || dirty} onClick={() => void runTest(false)}>
						Test connection
					</Button>
					<Button size="sm" variant="quiet" disabled={busy || dirty} onClick={() => void runTest(true)}>
						Test structured output
					</Button>
					{dirty && <Badge tone="neutral">Save first to test</Badge>}
				</div>
				{probe && (
					<p className={styles.notice} data-tone={probe.tone} role="status">
						{probe.text}
					</p>
				)}
				<p className={styles.note}>The structured-output test sends a tiny prompt with no code. Hosted tests may cost a fraction of a cent.</p>
			</section>

			{draft.provider !== "codex" && <SecretSection provider={draft.provider} />}

			<FineTuningSection draft={draft} viaCli={viaCli} set={set} />

			{dirty && (
				<div className={styles.saveBar}>
					<span className={styles.saveLabel}>Unsaved model & privacy changes</span>
					<div className={styles.actionRow}>
						<Button size="sm" variant="quiet" disabled={busy} onClick={() => setDraft({ ...target, allowCloud: target.cloudConsent })}>
							Discard
						</Button>
						<Button size="sm" variant="primary" loading={busy} onClick={() => void save()}>
							Save settings
						</Button>
					</div>
				</div>
			)}
		</div>
	);
};
