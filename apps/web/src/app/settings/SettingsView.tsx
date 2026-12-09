import { useState } from "react";
import { Button, ErrorState, LoadingState, type TabItem, Tabs } from "../../system";
import { useWorkspace } from "../workspace/Workspace";
import { AppearanceTab } from "./AppearanceTab";
import { ModelsTab } from "./ModelsTab";
import { RulesTab } from "./RulesTab";
import styles from "./Settings.module.css";
import { TuningTab } from "./TuningTab";

export type SettingsTab = "models" | "tuning" | "rules" | "appearance";

/** Repository and user settings: models & privacy, review execution defaults, and rules. */
export const SettingsView = ({ initialTab = "models" }: { initialTab?: SettingsTab | undefined }) => {
	const { health, plan, reload } = useWorkspace();
	const [tab, setTab] = useState<string>(initialTab);

	if (health.state === "loading") return <LoadingState title="Loading settings…" />;
	if (health.state === "error") {
		return (
			<ErrorState
				title="Couldn’t load settings"
				description={health.message}
				action={
					<Button size="sm" onClick={() => void reload()}>
						Try again
					</Button>
				}
			/>
		);
	}

	const target = health.value.target;
	const targetKey = `${target.repository}:${target.provider}:${target.model}:${target.privacy}:${target.cloudConsent}`;
	const items: TabItem[] = [
		{
			id: "models",
			label: "Models & privacy",
			panel: (
				<ModelsTab
					key={targetKey}
					target={target}
					onSaved={async () => {
						await reload();
						plan.retry();
					}}
				/>
			),
		},
		{
			id: "tuning",
			label: "Review defaults",
			panel: plan.options ? (
				<TuningTab
					key={JSON.stringify(plan.options)}
					initial={plan.options}
					plan={plan.draft}
					onSaved={async (next) => {
						plan.setOptions(next);
						plan.retry();
					}}
				/>
			) : (
				<LoadingState title="Loading review defaults…" />
			),
		},
		{ id: "rules", label: "Rules", panel: <RulesTab /> },
		{ id: "appearance", label: "Appearance", panel: <AppearanceTab /> },
	];

	return (
		<div className={styles.page}>
			<section className={styles.card} aria-labelledby="settings-title">
				<header className={styles.head}>
					<h1 id="settings-title" className={styles.title}>
						Settings
					</h1>
					<p className={styles.lede}>
						Pick who reads your code, tune how reviewers run, and manage repository rules. Changes apply to new reviews only.
					</p>
				</header>

				<Tabs label="Settings sections" value={tab} onChange={setTab} items={items} />
			</section>
		</div>
	);
};
