import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { type ComboboxState, comboboxKey } from "../lib/combobox-keys";
import { cx } from "../lib/cx";
import { useFloating } from "../lib/use-floating";
import styles from "./Combobox.module.css";
import { Field } from "./Field";
import floating from "./floating.module.css";
import { Icon } from "./Icon";

export type ComboboxOption = { value: string; label: string; detail?: string; disabled?: boolean };

const closed: ComboboxState = { open: false, active: -1 };

export const Combobox = ({
	label,
	options,
	value,
	onChange,
	placeholder,
	hint,
	error,
	disabled = false,
	loading = false,
	emptyText = "No matches",
}: {
	label: string;
	options: readonly ComboboxOption[];
	value: string | undefined;
	onChange: (value: string) => void;
	placeholder?: string;
	hint?: ReactNode;
	error?: ReactNode;
	disabled?: boolean;
	loading?: boolean;
	emptyText?: string;
}) => {
	const id = useId();
	const anchor = useRef<HTMLElement | null>(null);
	const listbox = useRef<HTMLDivElement>(null);
	const [state, setState] = useState(closed);
	const [query, setQuery] = useState<string | null>(null);
	const selected = options.find((option) => option.value === value);
	const needle = query?.trim().toLocaleLowerCase() ?? "";
	const visible = needle ? options.filter((option) => option.label.toLocaleLowerCase().includes(needle)) : options;
	const open = state.open && !disabled;
	const activeOption = visible[state.active];
	const optionId = (index: number) => `${id}-option-${index}`;

	useLayoutEffect(() => {
		const element = listbox.current;
		if (!element) return;
		if (open && !element.matches(":popover-open")) element.showPopover();
		if (!open && element.matches(":popover-open")) element.hidePopover();
	}, [open]);
	useFloating(open, anchor, listbox, { matchWidth: true, offset: 4 });
	useEffect(() => {
		if (state.active >= 0) document.getElementById(`${id}-option-${state.active}`)?.scrollIntoView({ block: "nearest" });
	}, [id, state.active]);

	const commit = (option: ComboboxOption | undefined) => {
		if (!option || option.disabled) return;
		onChange(option.value);
		setQuery(null);
		setState(closed);
	};

	return (
		<div className={styles.combobox}>
			<Field
				ref={(element) => {
					anchor.current = element?.parentElement ?? null;
				}}
				label={label}
				hint={hint}
				error={error}
				disabled={disabled}
				placeholder={placeholder}
				role="combobox"
				autoComplete="off"
				aria-autocomplete="list"
				aria-expanded={open}
				aria-controls={`${id}-listbox`}
				aria-activedescendant={open && activeOption ? optionId(state.active) : undefined}
				value={query ?? selected?.label ?? ""}
				suffix={<Icon name="chevronDown" className={cx(styles.chevron, open && styles.flipped)} />}
				onClick={() => setState(open ? closed : { open: true, active: -1 })}
				onChange={(event) => {
					setQuery(event.target.value);
					setState({ open: true, active: event.target.value ? 0 : -1 });
				}}
				onBlur={() => {
					setQuery(null);
					setState(closed);
				}}
				onKeyDown={(event) => {
					const result = comboboxKey(
						state,
						event.key,
						event.altKey,
						visible.map((option) => !option.disabled),
					);
					if (!result.handled && result.state === state) return;
					if (result.handled) event.preventDefault();
					setState(result.state);
					if (result.commit !== undefined) commit(visible[result.commit]);
					if (result.clear) setQuery("");
				}}
			/>
			<div
				ref={listbox}
				id={`${id}-listbox`}
				popover="manual"
				role="listbox"
				aria-label={label}
				aria-busy={loading || undefined}
				className={cx(floating.surface, styles.listbox)}
			>
				{loading && (
					<p className={styles.note}>
						<span className={styles.spinner} aria-hidden="true" />
						Loading…
					</p>
				)}
				{!loading && visible.length === 0 && <p className={styles.note}>{emptyText}</p>}
				{!loading &&
					visible.map((option, index) => (
						// biome-ignore lint/a11y/useFocusableInteractive: options stay unfocusable; the input owns focus through aria-activedescendant.
						// biome-ignore lint/a11y/useKeyWithClickEvents: the input handles the keyboard for every option.
						<div
							key={option.value}
							id={optionId(index)}
							role="option"
							aria-selected={option.value === value}
							aria-disabled={option.disabled || undefined}
							data-active={index === state.active || undefined}
							className={styles.option}
							onPointerDown={(event) => event.preventDefault()}
							onPointerMove={() => !option.disabled && setState({ open: true, active: index })}
							onClick={() => commit(option)}
						>
							<span className={styles.optionLabel}>{option.label}</span>
							{option.detail && <span className={styles.detail}>{option.detail}</span>}
							{option.value === value && <Icon name="check" className={styles.check} />}
						</div>
					))}
			</div>
		</div>
	);
};
