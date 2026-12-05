const secretName = "(?:api[_-]?key|password|secret|token)";
const assignedTo = String.raw`\s*(?::|=(?![=>]))\s*`;

const redactionRules: [RegExp, string][] = [
	[/\b(?:sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[A-Z0-9]{16})\b/g, "[REDACTED]"],
	[new RegExp(String.raw`(${secretName}${assignedTo})(["'\x60])([^\s"'\x60{}]{8,})\2`, "gi"), "$1$2[REDACTED]$2"],
	[new RegExp(String.raw`(${secretName}${assignedTo})(?=[^\s"'\x60]*[\d+/=-])[A-Za-z0-9_+/=-]{12,}(?=[\s,;]|$)`, "gim"), "$1[REDACTED]"],
	[/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g, "[REDACTED PRIVATE KEY]"],
];

export const redactionMarker = "[REDACTED";

export const redactSecrets = (text: string): string => {
	return redactionRules.reduce((result, [pattern, replacement]) => result.replace(pattern, replacement), text);
};

export const countRedactions = (text: string): number => {
	return redactionRules.reduce((count, [pattern]) => count + (text.match(pattern)?.length ?? 0), 0);
};

/** a model only ever sees redacted lines, so lines it left untouched are mapped back to the frozen source */
export const restoreRedactedLines = (source: string, draft: string): string => {
	const originals = new Map<string, string | null>();
	for (const line of source.split("\n")) {
		const redacted = redactSecrets(line);
		if (redacted === line) continue;
		const known = originals.get(redacted);
		originals.set(redacted, known === undefined || known === line ? line : null);
	}
	return draft
		.split("\n")
		.map((line) => originals.get(line) ?? line)
		.join("\n");
};
