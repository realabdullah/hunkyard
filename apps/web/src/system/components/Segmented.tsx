import { type ReactNode, useId } from "react";
import { cx } from "../lib/cx";
import styles from "./Segmented.module.css";

export type SegmentedOption<T extends string> = { value: T; label: ReactNode; disabled?: boolean };

export const Segmented = <T extends string>({
	label,
	options,
	value,
	onChange,
	size = "md",
	className,
}: {
	label: string;
	options: readonly SegmentedOption<T>[];
	value: T;
	onChange: (value: T) => void;
	size?: "sm" | "md";
	className?: string;
}) => {
	const name = useId();
	return (
		<fieldset className={cx(styles.group, styles[size], className)}>
			<legend className="visually-hidden">{label}</legend>
			{options.map((option) => (
				<label key={option.value} className={styles.segment}>
					<input
						type="radio"
						name={name}
						value={option.value}
						checked={option.value === value}
						disabled={option.disabled}
						className={styles.input}
						onChange={() => onChange(option.value)}
					/>
					{option.label}
				</label>
			))}
		</fieldset>
	);
};
