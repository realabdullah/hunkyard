import { useCallback, useEffect, useState } from "react";

export type Theme = "system" | "light" | "dark";
export type CursorIcon = "system" | "dot" | "pointer" | "crosshair" | "ring" | "diamond";
export type Appearance = { theme: Theme; moreContrast: boolean; cursorIcon: CursorIcon; cursorHints: boolean };

const storageKey = "hunkyard.appearance";
const syncEvent = "hunkyard:appearance";
const fallback: Appearance = { theme: "system", moreContrast: false, cursorIcon: "system", cursorHints: false };
const themes: readonly Theme[] = ["system", "light", "dark"];
const cursorIcons: readonly CursorIcon[] = ["system", "dot", "pointer", "crosshair", "ring", "diamond"];

const read = (): Appearance => {
	try {
		const saved: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "null");
		if (!saved || typeof saved !== "object") return fallback;
		const theme = "theme" in saved ? themes.find((entry) => entry === saved.theme) : undefined;
		const moreContrast = "moreContrast" in saved && saved.moreContrast === true;
		const cursorIcon = "cursorIcon" in saved ? cursorIcons.find((entry) => entry === saved.cursorIcon) : undefined;
		const cursorHints = "cursorHints" in saved && saved.cursorHints === true;
		return { theme: theme ?? "system", moreContrast, cursorIcon: cursorIcon ?? "system", cursorHints };
	} catch {
		return fallback;
	}
};

/** Sets the tokens' theme, contrast, and custom cursor hooks on the root; "system" defers to the OS. */
export const applyAppearance = ({ theme, moreContrast, cursorIcon }: Appearance) => {
	const root = document.documentElement;
	if (theme === "system") delete root.dataset.theme;
	else root.dataset.theme = theme;
	if (moreContrast) root.dataset.contrast = "more";
	else delete root.dataset.contrast;
	if (cursorIcon === "system") delete root.dataset.cursor;
	else root.dataset.cursor = cursorIcon;
};

export const useAppearance = () => {
	const [appearance, setAppearance] = useState(read);
	useEffect(() => {
		const onSync = () => setAppearance(read());
		window.addEventListener(syncEvent, onSync);
		return () => window.removeEventListener(syncEvent, onSync);
	}, []);
	useEffect(() => {
		applyAppearance(appearance);
	}, [appearance]);
	const update = useCallback((patch: Partial<Appearance>) => {
		setAppearance((current) => {
			const next = { ...current, ...patch };
			applyAppearance(next);
			try {
				localStorage.setItem(storageKey, JSON.stringify(next));
			} catch {
				// Storage blocked: the choice lasts for this page only.
			}
			window.dispatchEvent(new Event(syncEvent));
			return next;
		});
	}, []);
	return { appearance, update };
};

/** Applied before React renders so the first paint already has the saved theme. */
export const applySavedAppearance = () => applyAppearance(read());
