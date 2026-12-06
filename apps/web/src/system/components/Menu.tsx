import { type KeyboardEvent, type MouseEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { cx } from "../lib/cx";
import { indexForKey, typeaheadIndex } from "../lib/list-navigation";
import type { Align, Side } from "../lib/placement";
import { useFloating } from "../lib/use-floating";
import floating from "./floating.module.css";
import { Icon, type IconName } from "./Icon";
import { ariaShortcut, Kbd } from "./Kbd";
import styles from "./Menu.module.css";

export type MenuItem = {
	id: string;
	label: string;
	icon?: IconName | undefined;
	shortcut?: readonly string[];
	disabled?: boolean;
	danger?: boolean;
	onSelect: () => void;
};
export type MenuEntry = MenuItem | "separator";
export type MenuTriggerProps = {
	popoverTarget: string;
	"aria-haspopup": "menu";
	"aria-expanded": boolean;
	"aria-controls": string;
	onClick: (event: MouseEvent<HTMLElement>) => void;
	onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
};
type Focus = "first" | "last";

const typeaheadReset = 600;

export const MenuList = ({
	label,
	entries,
	focusOn,
	onDone,
}: {
	label: string;
	entries: readonly MenuEntry[];
	focusOn?: Focus | null;
	onDone?: () => void;
}) => {
	const items = entries.filter((entry): entry is MenuItem => entry !== "separator");
	const enabled = items.map((item) => !item.disabled);
	const buttons = useRef<Array<HTMLButtonElement | null>>([]);
	const typed = useRef({ query: "", at: 0 });
	const [active, setActive] = useState(-1);

	const focusItem = (index: number | undefined) => {
		if (index === undefined) return;
		setActive(index);
		buttons.current[index]?.focus();
	};
	// biome-ignore lint/correctness/useExhaustiveDependencies: focus moves only when the menu asks for it, not when items re-render.
	useEffect(() => {
		if (focusOn) focusItem(indexForKey(enabled, -1, focusOn === "first" ? "Home" : "End", "vertical"));
	}, [focusOn]);

	const onKeyDown = (event: KeyboardEvent) => {
		if (event.key === "Tab") return onDone?.();
		const next = indexForKey(enabled, active, event.key, "vertical");
		if (next !== undefined) {
			event.preventDefault();
			return focusItem(next);
		}
		if (event.key.length !== 1 || event.metaKey || event.ctrlKey || event.altKey) return;
		const now = Date.now();
		const query = now - typed.current.at > typeaheadReset ? event.key : typed.current.query + event.key;
		typed.current = { query, at: now };
		focusItem(
			typeaheadIndex(
				items.map((item) => item.label),
				enabled,
				query,
				active,
			),
		);
	};

	let index = -1;
	return (
		<div role="menu" aria-label={label} className={styles.list} onKeyDown={onKeyDown}>
			{entries.map((entry) => {
				if (entry === "separator") return <hr key={`separator-after-${index}`} className={styles.separator} />;
				index += 1;
				const itemIndex = index;
				return (
					<button
						key={entry.id}
						ref={(element) => {
							buttons.current[itemIndex] = element;
						}}
						type="button"
						role="menuitem"
						tabIndex={itemIndex === active ? 0 : -1}
						aria-disabled={entry.disabled || undefined}
						aria-keyshortcuts={ariaShortcut(entry.shortcut)}
						className={cx(styles.item, entry.danger && styles.danger)}
						onPointerMove={() => !entry.disabled && focusItem(itemIndex)}
						onClick={() => {
							if (entry.disabled) return;
							entry.onSelect();
							onDone?.();
						}}
					>
						{entry.icon && <Icon name={entry.icon} className={styles.icon} />}
						<span className={styles.label}>{entry.label}</span>
						{entry.shortcut && <Kbd keys={entry.shortcut} decorative />}
					</button>
				);
			})}
		</div>
	);
};

export const Menu = ({
	label,
	entries,
	trigger,
	side = "bottom",
	align = "start",
}: {
	label: string;
	entries: readonly MenuEntry[];
	trigger: (props: MenuTriggerProps) => ReactNode;
	side?: Side;
	align?: Align;
}) => {
	const id = useId();
	const panel = useRef<HTMLDivElement>(null);
	const anchor = useRef<HTMLElement | null>(null);
	const [open, setOpen] = useState(false);
	const [focusOn, setFocusOn] = useState<Focus | null>(null);
	useFloating(open, anchor, panel, { side, align });

	useEffect(() => {
		const element = panel.current;
		if (!element) return;
		const onToggle = () => {
			const opened = element.matches(":popover-open");
			setOpen(opened);
			setFocusOn((current) => (opened ? (current ?? "first") : null));
			if (!opened && (element.contains(document.activeElement) || document.activeElement === document.body)) anchor.current?.focus();
		};
		element.addEventListener("toggle", onToggle);
		return () => element.removeEventListener("toggle", onToggle);
	}, []);

	const openWith = (event: KeyboardEvent<HTMLElement>, focus: Focus) => {
		event.preventDefault();
		anchor.current = event.currentTarget;
		setFocusOn(focus);
		if (!panel.current?.matches(":popover-open")) panel.current?.showPopover();
	};
	const triggerProps: MenuTriggerProps = {
		popoverTarget: id,
		"aria-haspopup": "menu",
		"aria-expanded": open,
		"aria-controls": id,
		onClick: (event) => {
			anchor.current = event.currentTarget;
		},
		onKeyDown: (event) => {
			if (event.key === "ArrowDown") openWith(event, "first");
			if (event.key === "ArrowUp") openWith(event, "last");
		},
	};

	return (
		<>
			{trigger(triggerProps)}
			<div ref={panel} id={id} popover="auto" className={floating.surface}>
				{open && <MenuList label={label} entries={entries} focusOn={focusOn} onDone={() => panel.current?.hidePopover()} />}
			</div>
		</>
	);
};
