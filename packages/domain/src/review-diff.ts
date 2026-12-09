export type DiffHunk = {
	header: string;
	oldStart: number;
	oldCount: number;
	newStart: number;
	newCount: number;
	body: string;
	text: string;
};

const hunkHeaderPattern = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

const buildHunk = (header: string, match: RegExpMatchArray, bodyLines: string[]): DiffHunk => {
	const body = bodyLines.join("\n");
	return {
		header,
		oldStart: Number(match[1]),
		oldCount: match[2] === undefined ? 1 : Number(match[2]),
		newStart: Number(match[3]),
		newCount: match[4] === undefined ? 1 : Number(match[4]),
		body: body.replace(/\n+$/, ""),
		text: bodyLines.length ? `${header}\n${body}` : header,
	};
};

/** splits a single-file git diff section into its file header and parsed unified hunks. */
export const parseDiffHunks = (patchText: string): { header: string; hunks: DiffHunk[] } => {
	const lines = patchText.split("\n");
	const headerLines: string[] = [];
	const hunks: DiffHunk[] = [];
	let current: { header: string; match: RegExpMatchArray; bodyLines: string[] } | null = null;
	for (const line of lines) {
		const match = line.match(hunkHeaderPattern);
		if (match) {
			if (current) hunks.push(buildHunk(current.header, current.match, current.bodyLines));
			current = { header: line, match, bodyLines: [] };
		} else if (current) {
			current.bodyLines.push(line);
		} else {
			headerLines.push(line);
		}
	}
	if (current) hunks.push(buildHunk(current.header, current.match, current.bodyLines));
	return { header: headerLines.join("\n"), hunks };
};

/** keeps only the selected hunk indices of a single-file diff section while preserving headers and line numbers. */
export const filterPatchHunks = (patchText: string, keepIndices: ReadonlySet<number>): string => {
	const { header, hunks } = parseDiffHunks(patchText);
	const kept = hunks.filter((_, index) => keepIndices.has(index));
	if (!kept.length) return "";
	const joined = [header, ...kept.map((hunk) => hunk.text)].filter(Boolean).join("\n");
	return patchText.endsWith("\n") && !joined.endsWith("\n") ? `${joined}\n` : joined;
};

/** Add citation coordinates to changed lines without altering the stored Git diff. */
export const numberedReviewDiff = (diff: string): string => {
	let oldLine = 0;
	let newLine = 0;
	let inHunk = false;
	return diff
		.split("\n")
		.map((line) => {
			if (line.startsWith("diff --git ")) inHunk = false;
			const header = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
			if (header) {
				oldLine = Number(header[1]);
				newLine = Number(header[2]);
				inHunk = true;
			} else if (inHunk) {
				if (line.startsWith("+")) return `+${newLine++}|${line.slice(1)}`;
				if (line.startsWith("-")) return `-${oldLine++}|${line.slice(1)}`;
				if (line.startsWith(" ")) {
					oldLine++;
					newLine++;
				}
			}
			return line;
		})
		.join("\n");
};
