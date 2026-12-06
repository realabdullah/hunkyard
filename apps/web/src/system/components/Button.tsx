import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { cx } from "../lib/cx";
import styles from "./Button.module.css";
import { ariaShortcut, Kbd } from "./Kbd";

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
	variant?: "primary" | "secondary" | "quiet" | "danger";
	size?: "sm" | "md";
	loading?: boolean;
	icon?: ReactNode | undefined;
	shortcut?: readonly string[] | undefined;
	ref?: Ref<HTMLButtonElement>;
};

export const Button = ({
	variant = "secondary",
	size = "md",
	loading = false,
	icon,
	shortcut,
	className,
	children,
	onClick,
	type,
	...rest
}: ButtonProps) => {
	return (
		<button
			{...rest}
			type={type ?? "button"}
			className={cx(styles.button, styles[variant], styles[size], className)}
			aria-keyshortcuts={ariaShortcut(shortcut)}
			aria-disabled={loading || undefined}
			aria-busy={loading || undefined}
			data-loading={loading || undefined}
			onClick={loading ? undefined : onClick}
		>
			{loading ? <span className={styles.spinner} aria-hidden="true" /> : icon}
			{children}
			{shortcut && <Kbd keys={shortcut} className={styles.shortcut} decorative />}
		</button>
	);
};
