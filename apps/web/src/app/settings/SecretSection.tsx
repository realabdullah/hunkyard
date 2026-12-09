import type { Provider } from "@hunkyard/domain";
import { useState } from "react";
import { Button, Field, useToast } from "../../system";
import { errorMessage } from "../api/client";
import { saveSecret } from "../api/settings-actions";
import styles from "./Settings.module.css";
import { providerLabel } from "./settings-meta";

/** Saves or removes a provider secret outside the repository; hidden for Codex, which uses its own CLI login. */
export const SecretSection = ({ provider }: { provider: Provider }) => {
	const push = useToast();
	const [secret, setSecret] = useState("");
	const [busy, setBusy] = useState(false);

	const store = async (value: string | null) => {
		setBusy(true);
		try {
			await saveSecret(provider, value);
			setSecret("");
			push({ title: value === null ? "Saved key removed" : "Key saved privately" });
		} catch (cause) {
			push({ tone: "high", title: "Couldn’t update key", description: errorMessage(cause, "Try again.") });
		} finally {
			setBusy(false);
		}
	};

	const isClaude = provider === "claude-code";

	return (
		<section className={styles.section} aria-labelledby="settings-secret-title">
			<h2 id="settings-secret-title" className={styles.sectionTitle}>
				{isClaude ? "Token" : "API key"} for {providerLabel(provider)}
			</h2>
			<p className={styles.note}>
				{isClaude && (
					<>
						Run <code className={styles.code}>claude setup-token</code> in a terminal and paste the token it prints.{" "}
					</>
				)}
				Stored by the local server outside your repository. The API never sends it back. Environment variables work too.
			</p>
			<div className={styles.secretRow}>
				<Field
					label={isClaude ? "Claude Code token" : "Provider API key"}
					type="password"
					autoComplete="new-password"
					placeholder={isClaude ? "Paste token" : "Paste key"}
					value={secret}
					onChange={(event) => setSecret(event.target.value)}
				/>
				<div className={styles.secretActions}>
					<Button size="sm" variant="primary" disabled={busy || !secret} onClick={() => void store(secret)}>
						Save {isClaude ? "token" : "key"}
					</Button>
					<Button size="sm" variant="quiet" disabled={busy} onClick={() => void store(null)}>
						Remove saved
					</Button>
				</div>
			</div>
		</section>
	);
};
