import type { HTMLAttributes } from "react";
import { cx } from "../lib/cx";
import styles from "./Badge.module.css";

export type BadgeTone = "neutral" | "high" | "medium" | "low" | "add" | "del" | "private";

export const Badge = ({
	tone = "neutral",
	dot = tone !== "neutral",
	className,
	children,
	...rest
}: HTMLAttributes<HTMLSpanElement> & { tone?: BadgeTone; dot?: boolean }) => {
	return (
		<span {...rest} className={cx(styles.badge, styles[tone], className)}>
			{dot && <span className={styles.dot} aria-hidden="true" />}
			{children}
		</span>
	);
};
