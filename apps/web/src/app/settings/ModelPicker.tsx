import { isAgentCliProvider, isHostedProvider, type Provider } from "@hunkyard/domain";
import { useCallback, useEffect, useState } from "react";
import { Combobox, type ComboboxOption, Field, Icon } from "../../system";
import { errorMessage } from "../api/client";
import { listProviderModels } from "../api/settings-actions";
import styles from "./Settings.module.css";
import { providerLabel } from "./settings-meta";

type Listing = { state: "loading" } | { state: "ready"; models: string[] } | { state: "error"; message: string };

const customValue = "\u0000custom";

const providerKind = (provider: Provider) => {
	if (isAgentCliProvider(provider)) return "cli" as const;
	return isHostedProvider(provider) ? ("hosted" as const) : ("local" as const);
};

const errorHint = (message: string, kind: "cli" | "hosted" | "local", name: string) => {
	if (/unavailable/i.test(message) && kind === "local") {
		return "Nothing answered at this endpoint. Start the runtime and refresh, or type a name.";
	}
	if (/consent|local-only/i.test(message)) return `Save cloud consent for ${name} to see its models, or type a name.`;
	return `Couldn’t list models: ${message}`;
};

const hintFor = (listing: Listing, provider: Provider, models: readonly string[]) => {
	const name = providerLabel(provider);
	const kind = providerKind(provider);
	if (listing.state === "loading") return kind === "local" ? "Looking for installed models…" : `Loading ${name} models…`;
	if (listing.state === "error") return errorHint(listing.message, kind, name);
	if (!models.length) return "No models listed yet. Type a name.";
	const count = `${models.length} model${models.length === 1 ? "" : "s"}`;
	if (kind === "local") return `${count} served at this endpoint.`;
	if (kind === "hosted") return `${count} available to your ${name} key.`;
	return provider === "claude-code" ? "Each alias picks the latest version of that model." : `${count} offered by ${name}.`;
};

/** Model picker backed by `POST /models/list` (loopback-only for local runtimes), with a free-form fallback. */
export const ModelPicker = ({
	provider,
	endpoint,
	model,
	onChange,
}: {
	provider: Provider;
	endpoint: string;
	model: string;
	onChange: (model: string) => void;
}) => {
	const [listing, setListing] = useState<Listing>({ state: "loading" });
	const [custom, setCustom] = useState(false);
	const [attempt, setAttempt] = useState(0);
	const refresh = useCallback(() => setAttempt((count) => count + 1), []);

	// biome-ignore lint/correctness/useExhaustiveDependencies: attempt is the explicit refresh trigger.
	useEffect(() => {
		let alive = true;
		setListing({ state: "loading" });
		const timer = window.setTimeout(() => {
			listProviderModels(provider, endpoint).then(
				(models) => alive && setListing({ state: "ready", models }),
				(cause: unknown) => alive && setListing({ state: "error", message: errorMessage(cause, "Could not list models") }),
			);
		}, 350);
		return () => {
			alive = false;
			window.clearTimeout(timer);
		};
	}, [provider, endpoint, attempt]);

	const models = listing.state === "ready" ? listing.models : [];
	const freeForm = custom || listing.state === "error" || (listing.state === "ready" && models.length === 0);
	const hint = (
		<span className={styles.hintRow}>
			<span>{hintFor(listing, provider, models)}</span>
			{listing.state !== "loading" && (
				<button type="button" className={styles.inlineLink} onClick={refresh}>
					<Icon name="refresh" size={12} /> Refresh
				</button>
			)}
			{freeForm && models.length > 0 && (
				<button type="button" className={styles.inlineLink} onClick={() => setCustom(false)}>
					Pick from list
				</button>
			)}
		</span>
	);

	if (freeForm) {
		return (
			<Field label="Model" hint={hint} value={model} placeholder="Model name" spellCheck={false} onChange={(event) => onChange(event.target.value)} />
		);
	}

	const options: ComboboxOption[] = [
		...(model && !models.includes(model) ? [{ value: model, label: model, detail: "not listed" }] : []),
		...models.map((name) => ({ value: name, label: name })),
		{ value: customValue, label: "Enter a custom model name…" },
	];

	return (
		<Combobox
			label="Model"
			hint={hint}
			loading={listing.state === "loading"}
			options={options}
			value={model || undefined}
			placeholder="Choose a model"
			onChange={(picked) => {
				if (picked === customValue) setCustom(true);
				else onChange(picked);
			}}
		/>
	);
};
