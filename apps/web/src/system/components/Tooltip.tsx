import { type FocusEvent, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { Side } from "../lib/placement";
import { useFloating } from "../lib/use-floating";
import { Kbd } from "./Kbd";
import styles from "./Tooltip.module.css";

export type TooltipTriggerProps = {
	ref: (element: HTMLElement | null) => void;
	onPointerEnter: () => void;
	onPointerLeave: () => void;
	onFocus: (event: FocusEvent<HTMLElement>) => void;
	onBlur: () => void;
	"aria-describedby"?: string;
};

const showDelay = 450;
const hideDelay = 80;
const warmWindow = 600;
let lastHiddenAt = 0;

export const Tooltip = ({
	content,
	shortcut,
	side = "top",
	describe = true,
	open: forced,
	children,
}: {
	content: ReactNode;
	shortcut?: readonly string[] | undefined;
	side?: Side | undefined;
	describe?: boolean;
	open?: boolean;
	children: (trigger: TooltipTriggerProps) => ReactNode;
}) => {
	const id = useId();
	const [shown, setShown] = useState(false);
	const anchor = useRef<HTMLElement | null>(null);
	const bubble = useRef<HTMLDivElement>(null);
	const timer = useRef<number | undefined>(undefined);
	const open = forced ?? shown;

	const schedule = (next: boolean, delay: number) => {
		window.clearTimeout(timer.current);
		timer.current = window.setTimeout(() => {
			if (!next) lastHiddenAt = Date.now();
			setShown(next);
		}, delay);
	};
	const show = () => schedule(true, Date.now() - lastHiddenAt < warmWindow ? 0 : showDelay);
	const hide = () => schedule(false, hideDelay);

	useEffect(() => () => window.clearTimeout(timer.current), []);
	useEffect(() => {
		if (!open || forced) return;
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") setShown(false);
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [open, forced]);
	useLayoutEffect(() => {
		const element = bubble.current;
		if (!element) return;
		if (open && !element.matches(":popover-open")) element.showPopover();
		if (!open && element.matches(":popover-open")) element.hidePopover();
	}, [open]);
	useFloating(open, anchor, bubble, { side, align: "center", offset: 8 });

	const trigger: TooltipTriggerProps = {
		ref: (element) => {
			anchor.current = element;
		},
		onPointerEnter: show,
		onPointerLeave: hide,
		onFocus: (event) => {
			if (event.currentTarget.matches(":focus-visible")) schedule(true, 0);
		},
		onBlur: hide,
	};
	if (describe) trigger["aria-describedby"] = id;

	return (
		<>
			{children(trigger)}
			<div
				ref={bubble}
				id={id}
				popover="manual"
				role="tooltip"
				aria-hidden={describe ? undefined : true}
				className={styles.bubble}
				onPointerEnter={() => window.clearTimeout(timer.current)}
				onPointerLeave={hide}
			>
				{content}
				{shortcut && <Kbd keys={shortcut} />}
			</div>
		</>
	);
};
