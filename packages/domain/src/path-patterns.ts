import type { ReviewSnapshot } from "./snapshot";

const globToken = (pattern: string, index: number): { expression: string; length: number } => {
	const char = pattern[index] ?? "";
	if (pattern.startsWith("**/", index)) return { expression: "(?:.*/)?", length: 3 };
	if (pattern.startsWith("**", index)) return { expression: ".*", length: 2 };
	if (char === "*") return { expression: "[^/]*", length: 1 };
	if (char === "?") return { expression: "[^/]", length: 1 };
	return { expression: char.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), length: 1 };
};

export const matchesPath = (path: string, pattern: string): boolean => {
	const normalized = pattern.endsWith("/") ? `${pattern}**` : pattern;
	let expression = "";
	for (let index = 0; index < normalized.length; ) {
		const token = globToken(normalized, index);
		expression += token.expression;
		index += token.length;
	}
	return new RegExp(`^${expression}$`).test(path);
};

export const excludedPath = (path: string | null, exclusions: readonly string[]): boolean =>
	path !== null && exclusions.some((entry) => matchesPath(path, entry));

export const reviewRulePaths = (snapshot: ReviewSnapshot, files: string[]): string[] => [
	...new Set(
		snapshot.changes
			.filter((change) => files.includes(change.newPath ?? change.oldPath ?? ""))
			.flatMap((change) => [change.oldPath, change.newPath])
			.filter((path): path is string => path !== null),
	),
];
