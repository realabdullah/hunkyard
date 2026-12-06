import { type InputHTMLAttributes, type ReactNode, useId } from "react";
import { cx } from "../lib/cx";
import styles from "./Switch.module.css";

export type SwitchProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "role"> & { label: ReactNode; description?: ReactNode };

export const Switch = ({ label, description, className, id, ...rest }: SwitchProps) => {
	const ownId = useId();
	const inputId = id ?? ownId;
	return (
		<div className={cx(styles.row, className)}>
			<span className={styles.track}>
				<input
					{...rest}
					id={inputId}
					type="checkbox"
					// biome-ignore lint/a11y/useAriaPropsForRole: a native checkbox exposes its checked state as aria-checked.
					role="switch"
					className={styles.input}
					aria-describedby={description ? `${inputId}-description` : undefined}
				/>
				<span className={styles.thumb} aria-hidden="true" />
			</span>
			<span className={styles.text}>
				<label htmlFor={inputId} className={styles.label}>
					{label}
				</label>
				{description && (
					<span id={`${inputId}-description`} className={styles.description}>
						{description}
					</span>
				)}
			</span>
		</div>
	);
};
