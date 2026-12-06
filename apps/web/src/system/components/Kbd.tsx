import { cx } from "../lib/cx";
import styles from "./Kbd.module.css";

const isMac = typeof navigator !== "undefined" && navigator.userAgent.includes("Mac");

const keyNames: Record<string, { glyph: string; name: string; aria: string }> = {
	mod: isMac ? { glyph: "⌘", name: "Command", aria: "Meta" } : { glyph: "Ctrl", name: "Control", aria: "Control" },
	alt: isMac ? { glyph: "⌥", name: "Option", aria: "Alt" } : { glyph: "Alt", name: "Alt", aria: "Alt" },
	shift: { glyph: "⇧", name: "Shift", aria: "Shift" },
	enter: { glyph: "↵", name: "Enter", aria: "Enter" },
	esc: { glyph: "Esc", name: "Escape", aria: "Escape" },
	up: { glyph: "↑", name: "Up arrow", aria: "ArrowUp" },
	down: { glyph: "↓", name: "Down arrow", aria: "ArrowDown" },
	left: { glyph: "←", name: "Left arrow", aria: "ArrowLeft" },
	right: { glyph: "→", name: "Right arrow", aria: "ArrowRight" },
	tab: { glyph: "⇥", name: "Tab", aria: "Tab" },
};

export const ariaShortcut = (keys: readonly string[] | undefined) => keys?.map((key) => keyNames[key.toLowerCase()]?.aria ?? key).join("+");

export const Kbd = ({ keys, className, decorative = false }: { keys: readonly string[]; className?: string | undefined; decorative?: boolean }) => {
	return (
		<kbd className={cx(styles.combo, className)} aria-hidden={decorative || undefined}>
			{keys.map((key) => {
				const known = keyNames[key.toLowerCase()];
				return (
					<kbd key={key} className={styles.key} title={known?.name}>
						{known ? (
							<>
								<span aria-hidden="true">{known.glyph}</span>
								<span className="visually-hidden">{known.name}</span>
							</>
						) : (
							key
						)}
					</kbd>
				);
			})}
		</kbd>
	);
};
