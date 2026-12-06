import { type ReactNode, useId } from "react";
import { cx } from "../lib/cx";
import { useControllable } from "../lib/use-controllable";
import { useRoving } from "../lib/use-roving";
import styles from "./Tabs.module.css";

export type TabItem = { id: string; label: ReactNode; panel: ReactNode; count?: number; disabled?: boolean };

export const Tabs = ({
	label,
	items,
	value,
	defaultValue,
	onChange,
	className,
}: {
	label: string;
	items: readonly TabItem[];
	value?: string;
	defaultValue?: string;
	onChange?: (id: string) => void;
	className?: string;
}) => {
	const baseId = useId();
	const [current, setCurrent] = useControllable(value, defaultValue ?? items[0]?.id ?? "", onChange);
	const selected = items.findIndex((item) => item.id === current);
	const roving = useRoving({
		enabled: items.map((item) => !item.disabled),
		current: selected,
		orientation: "horizontal",
		onMove: (index) => {
			const item = items[index];
			if (item) setCurrent(item.id);
		},
	});
	const active = items[selected];
	return (
		<div className={cx(styles.tabs, className)}>
			<div role="tablist" aria-label={label} className={styles.list} onKeyDown={roving.onKeyDown}>
				{items.map((item, index) => (
					<button
						key={item.id}
						ref={roving.itemRef(index)}
						type="button"
						role="tab"
						id={`${baseId}-tab-${item.id}`}
						aria-selected={index === selected}
						aria-controls={`${baseId}-panel-${item.id}`}
						tabIndex={index === selected ? 0 : -1}
						disabled={item.disabled}
						className={styles.tab}
						onClick={() => setCurrent(item.id)}
					>
						{item.label}
						{item.count !== undefined && <span className={styles.count}>{item.count}</span>}
					</button>
				))}
			</div>
			{active && (
				// biome-ignore lint/a11y/noNoninteractiveTabindex: a tab panel is a Tab stop so text-only panels are reachable.
				<div role="tabpanel" id={`${baseId}-panel-${active.id}`} aria-labelledby={`${baseId}-tab-${active.id}`} tabIndex={0} className={styles.panel}>
					{active.panel}
				</div>
			)}
		</div>
	);
};
