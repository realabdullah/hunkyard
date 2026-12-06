import { type MouseEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { cx } from "../lib/cx";
import type { Align, Side } from "../lib/placement";
import { useFloating } from "../lib/use-floating";
import floating from "./floating.module.css";
import styles from "./Popover.module.css";

export type PopoverTriggerProps = {
	popoverTarget: string;
	"aria-haspopup": "dialog";
	"aria-expanded": boolean;
	"aria-controls": string;
	onClick: (event: MouseEvent<HTMLElement>) => void;
};

const focusable = "button:not(:disabled), [href], input:not(:disabled), select, textarea, [tabindex]:not([tabindex='-1'])";

export const PopoverCard = ({ title, children, className }: { title?: ReactNode; children: ReactNode; className?: string }) => {
	return (
		<div className={cx(styles.card, className)}>
			{title && <p className={styles.title}>{title}</p>}
			{children}
		</div>
	);
};

export const Popover = ({
	label,
	title,
	trigger,
	children,
	side = "bottom",
	align = "start",
}: {
	label: string;
	title?: ReactNode;
	trigger: (props: PopoverTriggerProps) => ReactNode;
	children: ReactNode;
	side?: Side;
	align?: Align;
}) => {
	const id = useId();
	const panel = useRef<HTMLDivElement>(null);
	const anchor = useRef<HTMLElement | null>(null);
	const [open, setOpen] = useState(false);
	useFloating(open, anchor, panel, { side, align, offset: 8 });

	useEffect(() => {
		const element = panel.current;
		if (!element) return;
		const onToggle = () => {
			const opened = element.matches(":popover-open");
			setOpen(opened);
			if (opened) element.querySelector<HTMLElement>(focusable)?.focus();
			else if (element.contains(document.activeElement) || document.activeElement === document.body) anchor.current?.focus();
		};
		element.addEventListener("toggle", onToggle);
		return () => element.removeEventListener("toggle", onToggle);
	}, []);

	return (
		<>
			{trigger({
				popoverTarget: id,
				"aria-haspopup": "dialog",
				"aria-expanded": open,
				"aria-controls": id,
				onClick: (event) => {
					anchor.current = event.currentTarget;
				},
			})}
			<div ref={panel} id={id} popover="auto" role="dialog" aria-label={label} tabIndex={-1} className={cx(floating.surface, styles.panel)}>
				<PopoverCard title={title}>{children}</PopoverCard>
			</div>
		</>
	);
};
