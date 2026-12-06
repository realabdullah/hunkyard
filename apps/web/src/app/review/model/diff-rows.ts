import { diffSections, type ReviewSnapshot } from "@hunkyard/domain";

/** One line of a file's change as the lens draws it; `gap` stands for the unchanged lines between hunks. */
export type DiffRow =
	| { id: string; kind: "add"; text: string; newNo: number }
	| { id: string; kind: "del"; text: string; oldNo: number }
	| { id: string; kind: "ctx"; text: string; oldNo: number; newNo: number }
	| { id: string; kind: "gap"; text: string };

const hunkHeader = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/;

const rowsOf = (patch: string): DiffRow[] => {
	const rows: DiffRow[] = [];
	let oldNo = 0;
	let newNo = 0;
	let inHunk = false;
	for (const line of patch.split("\n")) {
		const header = line.match(hunkHeader);
		if (header) {
			oldNo = Number(header[1]);
			newNo = Number(header[2]);
			inHunk = true;
			rows.push({ id: `@${oldNo},${newNo}`, kind: "gap", text: header[3]?.trim() ?? "" });
			continue;
		}
		if (!inHunk) continue;
		const marker = line[0];
		const text = line.slice(1);
		if (marker === "+") rows.push({ id: `+${newNo}`, kind: "add", text, newNo: newNo++ });
		else if (marker === "-") rows.push({ id: `-${oldNo}`, kind: "del", text, oldNo: oldNo++ });
		else if (marker === " ") rows.push({ id: ` ${newNo}`, kind: "ctx", text, oldNo: oldNo++, newNo: newNo++ });
	}
	return rows;
};

/** The change to one file, line by line, numbered on both sides so findings can anchor to either. */
export const diffRows = (snapshot: Pick<ReviewSnapshot, "diff" | "changes">, path: string): DiffRow[] => {
	const section = diffSections(snapshot).find((entry) => entry.newPath === path || entry.oldPath === path);
	return section ? rowsOf(section.text) : [];
};

/** Lines added and removed in each changed file. */
export const diffTotals = (snapshot: Pick<ReviewSnapshot, "diff" | "changes">) => {
	const totals = new Map<string, { added: number; removed: number }>();
	for (const section of diffSections(snapshot)) {
		const path = section.newPath ?? section.oldPath;
		if (!path) continue;
		const rows = rowsOf(section.text);
		totals.set(path, { added: rows.filter((row) => row.kind === "add").length, removed: rows.filter((row) => row.kind === "del").length });
	}
	return totals;
};

/** True when a finding at `line` on `side` sits on this row. */
export const rowHolds = (row: DiffRow, side: "old" | "new", line: number) => {
	if (row.kind === "gap") return false;
	if (side === "old") return row.kind !== "add" && row.oldNo === line;
	return row.kind !== "del" && row.newNo === line;
};
