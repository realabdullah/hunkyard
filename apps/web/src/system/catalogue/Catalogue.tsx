import { useState } from "react";
import { Segmented } from "../components/Segmented";
import { Switch } from "../components/Switch";
import { ToastProvider } from "../components/Toast";
import styles from "./Catalogue.module.css";
import { ControlsSection } from "./ControlsSection";
import { FoundationsSection } from "./FoundationsSection";
import { OverlaysSection } from "./OverlaysSection";

type Theme = "light" | "dark";

const Pane = ({ theme, density, contrast }: { theme: Theme; density: "comfortable" | "compact"; contrast: boolean }) => {
	return (
		<div className={styles.pane} data-theme={theme} data-density={density} data-contrast={contrast ? "more" : undefined}>
			<ToastProvider>
				<p className={styles.paneLabel}>
					{theme === "light" ? "Light" : "Dark"} · {density}
					{contrast ? " · increased contrast" : ""}
				</p>
				<FoundationsSection />
				<ControlsSection />
				<OverlaysSection />
			</ToastProvider>
		</div>
	);
};

export const Catalogue = () => {
	const [themes, setThemes] = useState<"light" | "dark" | "both">("both");
	const [density, setDensity] = useState<"comfortable" | "compact">("comfortable");
	const [contrast, setContrast] = useState(false);
	const shown: Theme[] = themes === "both" ? ["light", "dark"] : [themes];
	return (
		<div className={styles.catalogue}>
			<header className={styles.bar}>
				<h1>
					Hunkyard <span>design system</span>
				</h1>
				<div className={styles.controls}>
					<Segmented
						label="Theme"
						size="sm"
						value={themes}
						onChange={setThemes}
						options={[
							{ value: "light", label: "Light" },
							{ value: "dark", label: "Dark" },
							{ value: "both", label: "Both" },
						]}
					/>
					<Segmented
						label="Density"
						size="sm"
						value={density}
						onChange={setDensity}
						options={[
							{ value: "comfortable", label: "Comfortable" },
							{ value: "compact", label: "Compact" },
						]}
					/>
					<Switch label="Increased contrast" checked={contrast} onChange={(event) => setContrast(event.target.checked)} />
				</div>
			</header>
			<main className={styles.panes} data-count={shown.length}>
				{shown.map((theme) => (
					<Pane key={theme} theme={theme} density={density} contrast={contrast} />
				))}
			</main>
		</div>
	);
};
