export type KeyPress = { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean };

const modifiers = new Set(["mod", "shift", "alt"]);
const namedKeys: Partial<Record<string, string>> = { enter: "Enter", esc: "Escape" };

/** True when the press is exactly this combo: `mod` is ⌘ on a Mac and Ctrl elsewhere, and no other modifier may be held. */
export const matchesShortcut = (press: KeyPress, keys: readonly string[], isMac: boolean) => {
	const wanted = new Set(keys.map((key) => key.toLowerCase()).filter((key) => modifiers.has(key)));
	const main = keys.find((key) => !modifiers.has(key.toLowerCase()));
	if (!main) return false;
	const mod = isMac ? press.metaKey : press.ctrlKey;
	const stray = isMac ? press.ctrlKey : press.metaKey;
	if (stray || mod !== wanted.has("mod") || press.altKey !== wanted.has("alt")) return false;
	const expected = namedKeys[main.toLowerCase()] ?? main;
	// A printed symbol like "?" already implies Shift, so Shift is only checked for letters and named keys.
	const isSymbol = expected.length === 1 && expected.toLowerCase() === expected.toUpperCase();
	if (!isSymbol && press.shiftKey !== wanted.has("shift")) return false;
	return press.key.toLowerCase() === expected.toLowerCase();
};
