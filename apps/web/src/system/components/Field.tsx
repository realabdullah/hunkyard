import { type InputHTMLAttributes, type ReactNode, type Ref, useId } from "react";
import { cx } from "../lib/cx";
import styles from "./Field.module.css";
import { Icon } from "./Icon";

export type FieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, "size"> & {
	label: string;
	hint?: ReactNode;
	error?: ReactNode;
	hideLabel?: boolean;
	icon?: ReactNode;
	suffix?: ReactNode;
	ref?: Ref<HTMLInputElement>;
};

export const Field = ({ label, hint, error, hideLabel = false, icon, suffix, className, id, ...rest }: FieldProps) => {
	const ownId = useId();
	const inputId = id ?? ownId;
	const hintId = `${inputId}-hint`;
	const errorId = `${inputId}-error`;
	const describedBy = cx(hint ? hintId : undefined, error ? errorId : undefined) || undefined;
	return (
		<div className={cx(styles.field, className)}>
			<label htmlFor={inputId} className={hideLabel ? "visually-hidden" : styles.label}>
				{label}
			</label>
			<div className={styles.control} data-invalid={error ? true : undefined}>
				{icon && <span className={styles.icon}>{icon}</span>}
				<input {...rest} id={inputId} className={styles.input} aria-invalid={error ? true : undefined} aria-describedby={describedBy} />
				{suffix}
			</div>
			{hint && !error && (
				<p id={hintId} className={styles.hint}>
					{hint}
				</p>
			)}
			{error && (
				<p id={errorId} className={styles.error}>
					<Icon name="alert" size={14} />
					{error}
				</p>
			)}
		</div>
	);
};
