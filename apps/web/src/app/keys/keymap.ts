/** Every shortcut the app answers, in one table: the hotkeys, the hints and the keys dialog all read it. */
export const keymap = {
	palette: { keys: ["mod", "K"], label: "Open the command palette", group: "Everywhere" },
	keys: { keys: ["?"], label: "Show keyboard shortcuts", group: "Everywhere" },
	newReview: { keys: ["shift", "N"], label: "Start a new review", group: "Everywhere" },
	close: { keys: ["Esc"], label: "Close a menu, dialog or palette", group: "Everywhere" },
	start: { keys: ["mod", "enter"], label: "Start the review, from anywhere on Start", group: "Start" },
	startPlain: { keys: ["enter"], label: "Start the review when nothing else has focus", group: "Start" },
	readThrough: { keys: ["shift", "R"], label: "Read the change yourself, with no reviewers", group: "Start" },
	nextFinding: { keys: ["J"], label: "Next finding", group: "Review" },
	previousFinding: { keys: ["K"], label: "Previous finding", group: "Review" },
	nextUndecided: { keys: ["N"], label: "Next finding without a decision", group: "Review" },
	nextFile: { keys: ["]"], label: "Next file on the route", group: "Review" },
	previousFile: { keys: ["["], label: "Previous file on the route", group: "Review" },
	accept: { keys: ["A"], label: "Accept the finding", group: "Review" },
	dismiss: { keys: ["D"], label: "Dismiss the finding, then pick a reason with 1–5", group: "Review" },
	undo: { keys: ["U"], label: "Undo the last decision", group: "Review" },
	trace: { keys: ["E"], label: "Show or hide how the finding was checked", group: "Review" },
	markRead: { keys: ["R"], label: "Mark the file read", group: "Review" },
	lens: { keys: ["M"], label: "Map only, or open the lens", group: "Map" },
	fit: { keys: ["0"], label: "Fit the map to the screen", group: "Map" },
	zoomIn: { keys: ["="], label: "Zoom in", group: "Map" },
	zoomOut: { keys: ["-"], label: "Zoom out", group: "Map" },
} satisfies Record<string, { keys: readonly string[]; label: string; group: string }>;

export type ShortcutId = keyof typeof keymap;

export const shortcutIds = Object.keys(keymap).filter((id): id is ShortcutId => id in keymap);

export const shortcut = (id: ShortcutId) => keymap[id].keys;
