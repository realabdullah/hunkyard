import { useCallback, useEffect, useState } from "react";

export type Theme = "system" | "light" | "dark";
export type Appearance = { theme: Theme; moreContrast: boolean };

const storageKey = "hunkyard.appearance";
const fallback: Appearance = { theme: "system", moreContrast: false };
const themes: readonly Theme[] = ["system", "light", "dark"];

const read = (): Appearance => {
	try {
		const saved: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "null");
		if (!saved || typeof saved !== "object") return fallback;
		const theme = "theme" in saved ? themes.find((entry) => entry === saved.theme) : undefined;
		const moreContrast = "moreContrast" in saved && saved.moreContrast === true;
		return { theme: theme ?? "system", moreContrast };
	} catch {
		return fallback;
	}
};

/** Sets the tokens' theme and contrast hooks on the root; "system" defers to the OS for both. */
export const applyAppearance = ({ theme, moreContrast }: Appearance) => {
	const root = document.documentElement;
	if (theme === "system") delete root.dataset.theme;
	else root.dataset.theme = theme;
	if (moreContrast) root.dataset.contrast = "more";
	else delete root.dataset.contrast;
};

export const useAppearance = () => {
	const [appearance, setAppearance] = useState(read);
	useEffect(() => {
		applyAppearance(appearance);
		try {
			localStorage.setItem(storageKey, JSON.stringify(appearance));
		} catch {
			// Storage blocked: the choice lasts for this page only.
		}
	}, [appearance]);
	const update = useCallback((patch: Partial<Appearance>) => setAppearance((current) => ({ ...current, ...patch })), []);
	return { appearance, update };
};

/** Applied before React renders so the first paint already has the saved theme. */
export const applySavedAppearance = () => applyAppearance(read());
