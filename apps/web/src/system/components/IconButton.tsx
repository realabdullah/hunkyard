import type { ButtonHTMLAttributes } from "react";
import { cx } from "../lib/cx";
import type { Side } from "../lib/placement";
import { Icon, type IconName } from "./Icon";
import styles from "./IconButton.module.css";
import { ariaShortcut } from "./Kbd";
import { Tooltip } from "./Tooltip";

export type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children" | "aria-label"> & {
	icon: IconName;
	label: string;
	shortcut?: readonly string[];
	variant?: "quiet" | "secondary";
	size?: "sm" | "md";
	tooltipSide?: Side;
};

export const IconButton = ({ icon, label, shortcut, variant = "quiet", size = "md", tooltipSide, className, type, ...rest }: IconButtonProps) => {
	return (
		<Tooltip content={label} shortcut={shortcut} side={tooltipSide} describe={false}>
			{(trigger) => (
				<button
					{...rest}
					{...trigger}
					type={type ?? "button"}
					aria-label={label}
					aria-keyshortcuts={ariaShortcut(shortcut)}
					className={cx(styles.button, styles[variant], styles[size], className)}
				>
					<Icon name={icon} />
				</button>
			)}
		</Tooltip>
	);
};
