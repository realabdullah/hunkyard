export type Searchable = { label: string; group: string; keywords?: readonly string[] | undefined };

const scoreText = (text: string, needle: string) => {
	const haystack = text.toLocaleLowerCase();
	if (haystack.startsWith(needle)) return 3;
	if (haystack.split(/[\s/·.-]+/).some((word) => word.startsWith(needle))) return 2;
	return haystack.includes(needle) ? 1 : 0;
};

/** Keeps entries whose label, group or keywords match every typed word; label prefixes rank first, ties keep their order. */
export const filterCommands = <T extends Searchable>(entries: readonly T[], query: string): T[] => {
	const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
	if (!words.length) return [...entries];
	const scored = entries.map((entry, index) => {
		const texts = [entry.label, entry.group, ...(entry.keywords ?? [])];
		const perWord = words.map((word) => Math.max(...texts.map((text, at) => scoreText(text, word) * (at === 0 ? 2 : 1))));
		return { entry, index, score: perWord.every(Boolean) ? perWord.reduce((sum, value) => sum + value, 0) : 0 };
	});
	return scored
		.filter((item) => item.score > 0)
		.sort((a, b) => b.score - a.score || a.index - b.index)
		.map((item) => item.entry);
};
