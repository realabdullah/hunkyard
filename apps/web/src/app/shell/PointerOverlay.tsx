import { useEffect, useRef } from "react";
import type { CursorIcon } from "./appearance";
import styles from "./PointerOverlay.module.css";

const isTextTarget = (target: EventTarget | null) =>
	target instanceof Element && Boolean(target.closest("input:not([type=checkbox]):not([type=radio]), textarea, [contenteditable='true']"));

const isInteractive = (target: EventTarget | null) =>
	target instanceof Element && Boolean(target.closest("button, a, [role='button'], [role='tab'], [role='menuitem'], summary, label"));

const hintFrom = (target: EventTarget | null) => {
	if (!(target instanceof Element)) return "";
	const explicit = target.closest("[data-hint]")?.getAttribute("data-hint")?.trim();
	if (explicit) return explicit;
	return target.closest("button[aria-label], a[aria-label]")?.getAttribute("aria-label")?.trim() ?? "";
};

const syncCursor = (cursor: HTMLDivElement | null, event: PointerEvent, text: boolean) => {
	if (!cursor) return;
	cursor.style.transform = `translate3d(${event.clientX}px, ${event.clientY}px, 0)`;
	cursor.dataset.show = "true";
	cursor.dataset.text = String(text);
	cursor.dataset.interactive = String(isInteractive(event.target));
};

/** Crisp monochrome SVG shapes for each optional custom cursor style, shared between the live overlay and Settings preview. */
export const CursorGlyph = ({ icon, interactive = false }: { icon: Exclude<CursorIcon, "system">; interactive?: boolean }) => {
	if (icon === "dot") {
		return (
			<svg width="22" height="22" viewBox="0 0 22 22" className={styles.shape} data-scale="true" aria-hidden="true">
				{interactive ? (
					<circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" strokeWidth="1.5" />
				) : (
					<circle cx="11" cy="11" r="4" fill="currentColor" />
				)}
			</svg>
		);
	}
	if (icon === "pointer") {
		return (
			<svg width="20" height="20" viewBox="0 0 20 20" className={styles.shape} aria-hidden="true">
				<path d="M3.5 2.5L15.5 10.2L10.1 11.4L7.7 16.5L3.5 2.5Z" fill="currentColor" stroke="var(--card)" strokeWidth="1.4" strokeLinejoin="round" />
			</svg>
		);
	}
	if (icon === "crosshair") {
		return (
			<svg width="22" height="22" viewBox="0 0 22 22" className={styles.shape} data-scale="true" aria-hidden="true">
				<path d="M11 2V7M11 15V20M2 11H7M15 11H20" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
				<circle cx="11" cy="11" r={interactive ? 3.5 : 1.5} fill={interactive ? "none" : "currentColor"} stroke="currentColor" strokeWidth="1.3" />
			</svg>
		);
	}
	if (icon === "ring") {
		return (
			<svg width="22" height="22" viewBox="0 0 22 22" className={styles.shape} data-scale="true" aria-hidden="true">
				<circle cx="11" cy="11" r="7.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
				<circle cx="11" cy="11" r={interactive ? 2.5 : 1.5} fill="currentColor" />
			</svg>
		);
	}
	return (
		<svg width="22" height="22" viewBox="0 0 22 22" className={styles.shape} data-scale="true" aria-hidden="true">
			<rect
				x="7"
				y="7"
				width="8"
				height="8"
				rx="1.2"
				transform="rotate(45 11 11)"
				fill={interactive ? "none" : "currentColor"}
				stroke="currentColor"
				strokeWidth="1.5"
			/>
		</svg>
	);
};

/** Optional custom cursor and pointer-following contextual hint pill; gated to fine pointers and non-reduced motion. */
export const PointerOverlay = ({ cursorIcon, cursorHints }: { cursorIcon: CursorIcon; cursorHints: boolean }) => {
	const cursorRef = useRef<HTMLDivElement>(null);
	const pillRef = useRef<HTMLDivElement>(null);
	const active = cursorIcon !== "system" || cursorHints;

	useEffect(() => {
		if (!active) return;
		if (!window.matchMedia("(pointer: fine)").matches || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

		let tx = 0;
		let ty = 0;
		let px = 0;
		let py = 0;
		let raf = 0;

		const tick = () => {
			px += (tx - px) * 0.28;
			py += (ty - py) * 0.28;
			const pill = pillRef.current;
			if (pill) {
				const x = Math.min(Math.max(8, window.innerWidth - pill.offsetWidth - 12), px + 14);
				const y = Math.min(Math.max(8, window.innerHeight - pill.offsetHeight - 12), py + 16);
				pill.style.transform = `translate3d(${x}px, ${y}px, 0)`;
			}
			raf = Math.abs(tx - px) > 0.3 || Math.abs(ty - py) > 0.3 ? requestAnimationFrame(tick) : 0;
		};

		const onMove = (event: PointerEvent) => {
			tx = event.clientX;
			ty = event.clientY;
			const text = isTextTarget(event.target);
			syncCursor(cursorRef.current, event, text);
			const pill = pillRef.current;
			if (!pill || !cursorHints) return;
			const hint = text ? "" : hintFrom(event.target);
			if (pill.textContent !== hint) pill.textContent = hint;
			pill.dataset.show = String(Boolean(hint));
			if (!raf) raf = requestAnimationFrame(tick);
		};

		const onDown = () => {
			if (cursorRef.current) cursorRef.current.dataset.pressed = "true";
		};
		const onUp = () => {
			if (cursorRef.current) cursorRef.current.dataset.pressed = "false";
		};
		const onLeave = () => {
			if (cursorRef.current) cursorRef.current.dataset.show = "false";
			if (pillRef.current) pillRef.current.dataset.show = "false";
		};

		window.addEventListener("pointermove", onMove, { passive: true });
		window.addEventListener("pointerdown", onDown, { passive: true });
		window.addEventListener("pointerup", onUp, { passive: true });
		document.addEventListener("pointerleave", onLeave);
		return () => {
			if (raf) cancelAnimationFrame(raf);
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerdown", onDown);
			window.removeEventListener("pointerup", onUp);
			document.removeEventListener("pointerleave", onLeave);
		};
	}, [active, cursorHints]);

	if (!active) return null;

	return (
		<>
			{cursorIcon !== "system" && (
				<div ref={cursorRef} className={styles.cursor} data-centered={String(cursorIcon !== "pointer")} aria-hidden="true">
					<CursorGlyph icon={cursorIcon} />
				</div>
			)}
			{cursorHints && <div ref={pillRef} className={styles.pill} aria-hidden="true" />}
		</>
	);
};
