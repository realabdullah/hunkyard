import { Button, Icon, Segmented, type SegmentedOption, Switch } from "../../system";
import { type CursorIcon, type Theme, useAppearance } from "../shell/appearance";
import { CursorGlyph } from "../shell/PointerOverlay";
import styles from "./Settings.module.css";

const themeOptions: SegmentedOption<Theme>[] = [
	{ value: "system", label: "System" },
	{ value: "light", label: "Light" },
	{ value: "dark", label: "Dark" },
];

const cursorOptions: readonly { id: CursorIcon; name: string; blurb: string }[] = [
	{ id: "system", name: "System", blurb: "Default OS pointer" },
	{ id: "dot", name: "Dot", blurb: "Minimal precision dot" },
	{ id: "pointer", name: "Pointer", blurb: "Crisp Swiss arrowhead" },
	{ id: "crosshair", name: "Crosshair", blurb: "Blueprint reticle" },
	{ id: "ring", name: "Ring", blurb: "Hollow focus ring" },
	{ id: "diamond", name: "Diamond", blurb: "Sharp geometric mark" },
];

const CursorPreviewIcon = ({ id }: { id: CursorIcon }) => {
	if (id === "system") {
		return (
			<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
				<path d="M5 3L15 10.5L10.3 11.4L8.2 16L5 3Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
			</svg>
		);
	}
	return (
		<span className={styles.cursorGlyphBox} aria-hidden="true">
			<CursorGlyph icon={id} />
		</span>
	);
};

/** Theme, contrast, optional custom cursor icon, and pointer-following hints. */
export const AppearanceTab = () => {
	const { appearance, update } = useAppearance();

	return (
		<div className={styles.stack}>
			<section className={styles.section} aria-labelledby="appearance-theme-title">
				<h2 id="appearance-theme-title" className={styles.sectionTitle}>
					Theme & contrast
				</h2>
				<div className={styles.stack} style={{ gap: "var(--space-3)" }}>
					<Segmented label="Theme" options={themeOptions} value={appearance.theme} onChange={(theme) => update({ theme })} />
					<Switch
						label="Increased contrast"
						description="Darker text and stronger edges. On automatically when your system asks for it."
						checked={appearance.moreContrast}
						onChange={(event) => update({ moreContrast: event.target.checked })}
					/>
				</div>
			</section>

			<section className={styles.section} aria-labelledby="appearance-pointer-title">
				<h2 id="appearance-pointer-title" className={styles.sectionTitle}>
					Cursor & hints
				</h2>
				<Switch
					label="Following hints"
					description="Float a quiet contextual hint beside your pointer for map cards, findings, and controls."
					checked={appearance.cursorHints}
					onChange={(event) => update({ cursorHints: event.target.checked })}
				/>

				<div className={styles.stack} style={{ gap: "var(--space-2)" }}>
					<span className={styles.groupLabel}>Cursor icon</span>
					<div className={styles.cursorGrid}>
						{cursorOptions.map((option) => {
							const active = appearance.cursorIcon === option.id;
							return (
								<button
									key={option.id}
									type="button"
									className={styles.cursorCard}
									aria-pressed={active}
									data-hint={`Use ${option.name} cursor`}
									onClick={() => update({ cursorIcon: option.id })}
								>
									<span className={styles.cursorTop}>
										<CursorPreviewIcon id={option.id} />
										{active && <Icon name="check" size={14} />}
									</span>
									<span className={styles.providerName}>{option.name}</span>
									<span className={styles.providerBlurb}>{option.blurb}</span>
								</button>
							);
						})}
					</div>
				</div>

				<div className={styles.cursorPad} data-hint="Hover items here to test your cursor & hints">
					<span className={styles.note}>Try it here:</span>
					<Button size="sm" variant="secondary" data-hint="Sample action · Accept (A)">
						Accept
					</Button>
					<Button size="sm" variant="quiet" data-hint="Line 42 · Jump to finding">
						Line 42
					</Button>
				</div>

				<p className={styles.note}>
					Custom cursors and following hints automatically turn off on touch screens, in text inputs, and when reduced motion is on.
				</p>
			</section>
		</div>
	);
};
