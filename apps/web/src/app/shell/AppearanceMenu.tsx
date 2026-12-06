import { IconButton, Popover, Segmented, Switch } from "../../system";
import type { Appearance, Theme } from "./appearance";
import styles from "./Shell.module.css";

const themeOptions: { value: Theme; label: string }[] = [
	{ value: "system", label: "System" },
	{ value: "light", label: "Light" },
	{ value: "dark", label: "Dark" },
];

export const AppearanceMenu = ({ appearance, update }: { appearance: Appearance; update: (patch: Partial<Appearance>) => void }) => (
	<Popover
		label="Appearance"
		title="Appearance"
		align="end"
		trigger={(props) => <IconButton {...props} icon="contrast" label="Appearance" size="sm" tooltipSide="bottom" />}
	>
		<div className={styles.appearance}>
			<Segmented label="Theme" options={themeOptions} value={appearance.theme} onChange={(theme) => update({ theme })} size="sm" />
			<Switch
				label="Increased contrast"
				description="Darker text and stronger edges. On by default when your system asks for it."
				checked={appearance.moreContrast}
				onChange={(event) => update({ moreContrast: event.target.checked })}
			/>
		</div>
	</Popover>
);
