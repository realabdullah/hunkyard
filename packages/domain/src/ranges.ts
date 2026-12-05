import type { ReviewSnapshot } from "./snapshot";

const gitEscapeBytes: Record<string, number> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, "\\": 92 };
const gitEscapeChars: Record<number, string> = Object.fromEntries(Object.entries(gitEscapeBytes).map(([char, byte]) => [byte, char]));

const decodeEscape = (quoted: string, index: number, bytes: number[]): number => {
	const octal = quoted.slice(index + 1).match(/^[0-7]{3}/)?.[0];
	if (octal) {
		bytes.push(Number.parseInt(octal, 8));
		return index + 3;
	}
	const byte = gitEscapeBytes[quoted[index + 1] ?? ""];
	if (byte === undefined) throw new Error("Invalid quoted Git path.");
	bytes.push(byte);
	return index + 1;
};

const decodePath = (header: string): string | null => {
	const value = header.replace(/\t$/, "");
	if (value === "/dev/null") return null;
	if (!value.startsWith('"')) return value.slice(2);
	const bytes: number[] = [];
	const quoted = value.slice(1, -1);
	for (let index = 0; index < quoted.length; index += 1) {
		const char = quoted[index];
		if (char === "\\") index = decodeEscape(quoted, index, bytes);
		else if (char) bytes.push(...new TextEncoder().encode(char));
	}
	return new TextDecoder().decode(new Uint8Array(bytes)).slice(2);
};

const quotedGitPath = (prefix: string, path: string): string => {
	let escaped = false;
	const value = Array.from(new TextEncoder().encode(`${prefix}/${path}`), (byte) => {
		const control = gitEscapeChars[byte];
		if (control) {
			escaped = true;
			return `\\${control}`;
		}
		if (byte < 32 || byte >= 127) {
			escaped = true;
			return `\\${byte.toString(8).padStart(3, "0")}`;
		}
		return String.fromCharCode(byte);
	}).join("");
	return escaped ? `"${value}"` : value;
};

const decodedHeaderPath = (header: string | undefined) => (header ? decodePath(header) : null);

export const diffSections = (snapshot: Pick<ReviewSnapshot, "diff" | "changes">) =>
	snapshot.diff
		.split(/^diff --git /m)
		.slice(1)
		.map((body) => {
			const header = body.split("\n")[0];
			const change = snapshot.changes.find((entry) => {
				const oldPath = entry.oldPath ?? entry.newPath;
				const newPath = entry.newPath ?? entry.oldPath;
				return oldPath && newPath && header === `${quotedGitPath("a", oldPath)} ${quotedGitPath("b", newPath)}`;
			});
			return {
				text: `diff --git ${body}`,
				oldPath: change ? change.oldPath : decodedHeaderPath(body.match(/^--- (.+)$/m)?.[1]),
				newPath: change ? change.newPath : decodedHeaderPath(body.match(/^\+\+\+ (.+)$/m)?.[1]),
			};
		});

const forEachChangedLine = (patch: string, visit: (side: "old" | "new", line: number) => void) => {
	let oldLine = 0;
	let newLine = 0;
	let inHunk = false;
	for (const line of patch.split("\n")) {
		const header = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
		if (header) {
			oldLine = Number(header[1]);
			newLine = Number(header[2]);
			inHunk = true;
			continue;
		}
		if (!inHunk) continue;
		if (line.startsWith("+")) {
			visit("new", newLine);
			newLine += 1;
			continue;
		}
		if (line.startsWith("-")) {
			visit("old", oldLine);
			oldLine += 1;
			continue;
		}
		if (line.startsWith(" ")) {
			oldLine += 1;
			newLine += 1;
		}
	}
};

export const changedLines = (snapshot: ReviewSnapshot): Map<string, Set<number>> => {
	const ranges = new Map<string, Set<number>>();
	for (const patch of diffSections(snapshot)) {
		const change = snapshot.changes.find(
			(entry) => (patch.newPath !== null && entry.newPath === patch.newPath) || (patch.oldPath !== null && entry.oldPath === patch.oldPath),
		);
		if (!change || change.binary) continue;
		forEachChangedLine(patch.text, (side, line) => {
			const path = side === "new" ? patch.newPath : patch.oldPath;
			if (!path) return;
			const key = `${side}:${path}`;
			ranges.set(key, (ranges.get(key) ?? new Set<number>()).add(line));
		});
	}
	return ranges;
};

// Changed lines depend only on the diff and change records; a deep-frozen snapshot cannot alter them.
const frozenRanges = new WeakMap<ReviewSnapshot, Map<string, Set<number>>>();
export const cachedChangedLines = (snapshot: ReviewSnapshot) => {
	const frozen = Object.isFrozen(snapshot) && Object.isFrozen(snapshot.changes) && snapshot.changes.every((change) => Object.isFrozen(change));
	const cached = frozen ? frozenRanges.get(snapshot) : undefined;
	if (cached) return cached;
	const ranges = changedLines(snapshot);
	if (frozen) frozenRanges.set(snapshot, ranges);
	return ranges;
};
