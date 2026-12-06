/** Every shortcut the app answers, in one table: the hotkeys, the hints and the keys dialog all read it. */
export const keymap = {
	palette: { keys: ["mod", "K"], label: "Open the command palette", group: "Everywhere" },
	keys: { keys: ["?"], label: "Show keyboard shortcuts", group: "Everywhere" },
	newReview: { keys: ["N"], label: "Start a new review", group: "Everywhere" },
	close: { keys: ["Esc"], label: "Close a menu, dialog or palette", group: "Everywhere" },
	start: { keys: ["mod", "enter"], label: "Start the review, from anywhere on Start", group: "Start" },
	startPlain: { keys: ["enter"], label: "Start the review when nothing else has focus", group: "Start" },
	readThrough: { keys: ["shift", "R"], label: "Read the change yourself, with no reviewers", group: "Start" },
} satisfies Record<string, { keys: readonly string[]; label: string; group: string }>;

export type ShortcutId = keyof typeof keymap;

export const shortcutIds = Object.keys(keymap).filter((id): id is ShortcutId => id in keymap);

export const shortcut = (id: ShortcutId) => keymap[id].keys;
