import { useEffect, useRef } from "react";
import { keymap, type ShortcutId, shortcutIds } from "./keymap";
import { matchesShortcut } from "./match-shortcut";

const isMac = navigator.userAgent.includes("Mac");
const textEntry = "input, textarea, select, [contenteditable='true'], [role='combobox']";
const interactive = `${textEntry}, button, a[href], [role='option'], [role='menuitem']`;

const blocked = (event: KeyboardEvent, keys: readonly string[]) => {
	const target = event.target instanceof Element ? event.target : null;
	const usesMod = keys.includes("mod");
	// Typing stays typing; only ⌘/Ctrl combos reach through a text field or an open dialog.
	if (!usesMod && target?.closest(textEntry)) return true;
	if (!usesMod && document.querySelector("dialog[open]")) return true;
	return keys.includes("enter") && !usesMod && Boolean(target?.closest(interactive));
};

/** Binds shortcuts from the keymap for as long as the calling screen is mounted. */
export const useHotkeys = (handlers: Partial<Record<ShortcutId, (() => void) | undefined>>) => {
	const latest = useRef(handlers);
	latest.current = handlers;
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.defaultPrevented || event.isComposing) return;
			for (const id of shortcutIds) {
				const handler = latest.current[id];
				const keys = keymap[id].keys;
				if (!handler || !matchesShortcut(event, keys, isMac) || blocked(event, keys)) continue;
				event.preventDefault();
				handler();
				return;
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, []);
};
