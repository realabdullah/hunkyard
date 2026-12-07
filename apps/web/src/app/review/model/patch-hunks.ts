export type PatchLine = { at: number; kind: "add" | "del" | "ctx"; text: string };
export type Hunk = {
	id: number;
	oldStart: number;
	oldCount: number;
	lines: PatchLine[];
	/** Whether the file still ends with a newline after this hunk, when the hunk reaches the end of the file. */
	endsWithNewline: { old: boolean; new: boolean };
};

const header = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/;
const kinds: Record<string, PatchLine["kind"]> = { "+": "add", "-": "del", " ": "ctx" };

/** Adds one body line of a diff to its hunk; "\ No newline" marks the side(s) of the line before it. */
const addLine = (hunk: Hunk, raw: string) => {
	const last = hunk.lines.at(-1);
	if (raw.startsWith("\\") && last) {
		if (last.kind !== "add") hunk.endsWithNewline.old = false;
		if (last.kind !== "del") hunk.endsWithNewline.new = false;
		return;
	}
	const kind = kinds[raw[0] ?? ""];
	if (kind) hunk.lines.push({ at: hunk.lines.length, kind, text: raw.slice(1) });
};

/** Reads the hunks of a unified diff, as the server previews a patch against the frozen file. */
export const parseHunks = (preview: string): Hunk[] => {
	const hunks: Hunk[] = [];
	for (const raw of preview.split("\n")) {
		const start = header.exec(raw);
		const hunk = hunks.at(-1);
		if (start)
			hunks.push({
				id: hunks.length,
				oldStart: Number(start[1]),
				oldCount: start[2] === undefined ? 1 : Number(start[2]),
				lines: [],
				endsWithNewline: { old: true, new: true },
			});
		else if (hunk) addLine(hunk, raw);
	}
	return hunks;
};

/** True when the hunk's lines in the frozen file include the line the finding is about. */
export const hunkCovers = (hunk: Hunk, line: number) => line >= hunk.oldStart && line < hunk.oldStart + Math.max(1, hunk.oldCount);

/** True when the hunk only changes whether the file ends with a newline. */
export const onlyNewline = (hunk: Hunk) => {
	const removed = hunk.lines.filter((line) => line.kind === "del").map((line) => line.text);
	const added = hunk.lines.filter((line) => line.kind === "add").map((line) => line.text);
	return removed.join("\n") === added.join("\n") && hunk.endsWithNewline.old !== hunk.endsWithNewline.new;
};

/** The frozen file with only the chosen hunks applied: how a reviewer leaves part of a drafted fix out. */
export const applyHunks = (source: string, hunks: Hunk[], keep: (hunk: Hunk) => boolean) => {
	const endsWithNewline = source.endsWith("\n");
	const lines = (endsWithNewline ? source.slice(0, -1) : source).split("\n");
	const result: string[] = [];
	let next = 0;
	let newline = endsWithNewline;
	for (const hunk of hunks) {
		const from = hunk.oldCount === 0 ? hunk.oldStart : hunk.oldStart - 1;
		result.push(...lines.slice(next, from));
		const kept = keep(hunk);
		result.push(...hunk.lines.filter((line) => line.kind === "ctx" || line.kind === (kept ? "add" : "del")).map((line) => line.text));
		next = from + hunk.oldCount;
		if (kept && next >= lines.length) newline = hunk.endsWithNewline.new;
	}
	result.push(...lines.slice(next));
	return `${result.join("\n")}${newline ? "\n" : ""}`;
};
