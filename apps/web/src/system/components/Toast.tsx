import { createContext, type ReactNode, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { cx } from "../lib/cx";
import { Button } from "./Button";
import { IconButton } from "./IconButton";
import styles from "./Toast.module.css";

export type ToastInput = {
	title: string;
	description?: string;
	tone?: "neutral" | "high" | "add" | "private";
	action?: { label: string; onClick: () => void };
	duration?: number;
};
type ShownToast = ToastInput & { id: number };

const defaultDuration = 5000;
const maxShown = 3;
const ToastContext = createContext<(toast: ToastInput) => void>(() => undefined);

export const useToast = () => useContext(ToastContext);

export const ToastCard = ({ toast, onDismiss, className }: { toast: ToastInput; onDismiss?: () => void; className?: string }) => {
	const timer = useRef<number | undefined>(undefined);
	const dismiss = useRef(onDismiss);
	dismiss.current = onDismiss;
	const timed = Boolean(onDismiss) && toast.duration !== Number.POSITIVE_INFINITY;
	const pause = () => window.clearTimeout(timer.current);
	const resume = useCallback(() => {
		if (!timed) return;
		window.clearTimeout(timer.current);
		timer.current = window.setTimeout(() => dismiss.current?.(), toast.duration ?? defaultDuration);
	}, [timed, toast.duration]);
	useEffect(() => {
		resume();
		return () => window.clearTimeout(timer.current);
	}, [resume]);

	return (
		// biome-ignore lint/a11y/noNoninteractiveElementInteractions: hover and focus only pause the dismiss timer.
		// biome-ignore lint/a11y/noStaticElementInteractions: hover and focus only pause the dismiss timer.
		<div
			className={cx(styles.toast, className)}
			data-tone={toast.tone ?? "neutral"}
			onPointerEnter={pause}
			onPointerLeave={resume}
			onFocus={pause}
			onBlur={resume}
		>
			<span className={styles.mark} aria-hidden="true" />
			<div className={styles.text}>
				<p className={styles.title}>{toast.title}</p>
				{toast.description && <p className={styles.description}>{toast.description}</p>}
			</div>
			{toast.action && (
				<Button
					size="sm"
					variant="secondary"
					onClick={() => {
						toast.action?.onClick();
						onDismiss?.();
					}}
				>
					{toast.action.label}
				</Button>
			)}
			{onDismiss && <IconButton icon="close" label="Dismiss" size="sm" onClick={onDismiss} />}
		</div>
	);
};

export const ToastProvider = ({ children }: { children: ReactNode }) => {
	const region = useRef<HTMLElement>(null);
	const nextId = useRef(0);
	const [toasts, setToasts] = useState<ShownToast[]>([]);
	const push = useCallback((toast: ToastInput) => {
		nextId.current += 1;
		const id = nextId.current;
		setToasts((current) => [...current, { ...toast, id }].slice(-maxShown));
	}, []);
	const dismiss = (id: number) => setToasts((current) => current.filter((toast) => toast.id !== id));

	useLayoutEffect(() => {
		const element = region.current;
		if (!element || toasts.length === 0) return;
		if (element.matches(":popover-open")) element.hidePopover();
		element.showPopover();
	}, [toasts.length]);

	return (
		<ToastContext value={push}>
			{children}
			<section ref={region} popover="manual" aria-label="Notifications" className={styles.region}>
				<ol aria-live="polite" className={styles.stack}>
					{toasts.map((toast) => (
						<li key={toast.id} role={toast.tone === "high" ? "alert" : undefined}>
							<ToastCard toast={toast} onDismiss={() => dismiss(toast.id)} />
						</li>
					))}
				</ol>
			</section>
		</ToastContext>
	);
};
