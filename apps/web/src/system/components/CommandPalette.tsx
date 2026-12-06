import { type KeyboardEvent, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { filterCommands } from "../lib/command-filter";
import { stepIndex } from "../lib/list-navigation";
import styles from "./CommandPalette.module.css";
import { Icon, type IconName } from "./Icon";
import { Kbd } from "./Kbd";

export type Command = {
	id: string;
	label: string;
	group: string;
	detail?: string | undefined;
	icon?: IconName | undefined;
	shortcut?: readonly string[] | undefined;
	keywords?: readonly string[] | undefined;
	onSelect: () => void;
};

const arrowSteps: Partial<Record<string, 1 | -1>> = { ArrowDown: 1, ArrowUp: -1 };

const groupsOf = (commands: readonly Command[]) => {
	const groups = new Map<string, Command[]>();
	for (const command of commands) groups.set(command.group, [...(groups.get(command.group) ?? []), command]);
	return [...groups];
};

/** A modal search over every command; the input keeps focus and points at the active option. */
export const CommandPalette = ({
	open,
	onClose,
	commands,
	label = "Commands",
	placeholder = "Type a command or search",
}: {
	open: boolean;
	onClose: () => void;
	commands: readonly Command[];
	label?: string;
	placeholder?: string;
}) => {
	const id = useId();
	const dialog = useRef<HTMLDialogElement>(null);
	const [query, setQuery] = useState("");
	const [active, setActive] = useState(0);
	const visible = filterCommands(commands, query);
	const ordered = groupsOf(visible).flatMap(([, entries]) => entries);
	const optionId = (index: number) => `${id}-option-${index}`;

	useLayoutEffect(() => {
		const element = dialog.current;
		if (!element) return;
		if (open && !element.open) element.showModal();
		if (!open && element.open) element.close();
		if (open) {
			setQuery("");
			setActive(0);
		}
	}, [open]);
	useEffect(() => {
		document.getElementById(`${id}-option-${active}`)?.scrollIntoView({ block: "nearest" });
	}, [id, active]);

	const run = (command: Command | undefined) => {
		if (!command) return;
		onClose();
		command.onSelect();
	};
	const onKeyDown = (event: KeyboardEvent) => {
		const step = arrowSteps[event.key];
		if (step) {
			event.preventDefault();
			setActive(
				(current) =>
					stepIndex(
						ordered.map(() => true),
						current,
						step,
					) ?? 0,
			);
		}
		if (event.key === "Enter") {
			event.preventDefault();
			run(ordered[active]);
		}
	};

	let index = -1;
	return (
		// biome-ignore lint/a11y/useKeyWithClickEvents: a click on the backdrop mirrors Esc, which the cancel event already handles.
		<dialog
			ref={dialog}
			aria-label={label}
			className={styles.palette}
			onCancel={(event) => {
				event.preventDefault();
				onClose();
			}}
			onClick={(event) => {
				if (event.target === event.currentTarget) onClose();
			}}
		>
			<div className={styles.search}>
				<Icon name="search" className={styles.searchIcon} />
				<input
					className={styles.input}
					role="combobox"
					aria-label={label}
					aria-expanded="true"
					aria-controls={`${id}-list`}
					aria-autocomplete="list"
					aria-activedescendant={ordered.length ? optionId(active) : undefined}
					autoComplete="off"
					spellCheck={false}
					placeholder={placeholder}
					value={query}
					onChange={(event) => {
						setQuery(event.target.value);
						setActive(0);
					}}
					onKeyDown={onKeyDown}
				/>
				<Kbd keys={["Esc"]} decorative />
			</div>
			<div id={`${id}-list`} role="listbox" aria-label={label} className={styles.list}>
				{ordered.length === 0 && <p className={styles.empty}>No commands match “{query.trim()}”.</p>}
				{groupsOf(visible).map(([group, entries]) => (
					// biome-ignore lint/a11y/useSemanticElements: an option group inside a listbox must be role="group"; a fieldset would break the listbox.
					<div key={group} role="group" aria-labelledby={`${id}-${group}`} className={styles.group}>
						<p id={`${id}-${group}`} className={styles.heading}>
							{group}
						</p>
						{entries.map((command) => {
							index += 1;
							const itemIndex = index;
							return (
								// biome-ignore lint/a11y/useFocusableInteractive: options stay unfocusable; the input owns focus through aria-activedescendant.
								// biome-ignore lint/a11y/useKeyWithClickEvents: the input handles the keyboard for every option.
								<div
									key={command.id}
									id={optionId(itemIndex)}
									role="option"
									aria-selected={itemIndex === active}
									className={styles.option}
									onPointerDown={(event) => event.preventDefault()}
									onPointerMove={() => setActive(itemIndex)}
									onClick={() => run(command)}
								>
									{command.icon && <Icon name={command.icon} className={styles.icon} />}
									<span className={styles.label}>{command.label}</span>
									{command.detail && <span className={styles.detail}>{command.detail}</span>}
									{command.shortcut && <Kbd keys={command.shortcut} decorative />}
								</div>
							);
						})}
					</div>
				))}
			</div>
		</dialog>
	);
};
