import type { Finding } from "@hunkyard/domain";
import { type DiffRow, rowHolds } from "./diff-rows";
import { type Tone, toneOf } from "./findings";

export type Cell = { at: number; kind: "add" | "del" | "ctx" | "mix"; tone: Tone | null };

const toneRank: Record<Tone, number> = { high: 0, medium: 1, low: 2 };
const maxCells = 36;

const kindOf = (rows: DiffRow[]): Cell["kind"] => {
	const adds = rows.some((row) => row.kind === "add");
	const dels = rows.some((row) => row.kind === "del");
	if (adds && dels) return "mix";
	if (adds) return "add";
	return dels ? "del" : "ctx";
};

const strongest = (rows: DiffRow[], findings: Finding[]) => {
	const tones = findings
		.filter((finding) => rows.some((row) => rowHolds(row, finding.side, finding.line)))
		.map((finding) => toneOf[finding.severity]);
	return tones.sort((a, b) => toneRank[a] - toneRank[b])[0] ?? null;
};

/**
 * A file's change as a strip of at most 36 cells, top to bottom: where lines were added or
 * removed, and where the strongest finding sits. Long files share several rows per cell.
 */
export const fingerprint = (rows: DiffRow[], findings: Finding[]): Cell[] => {
	const lines = rows.filter((row) => row.kind !== "gap");
	const perCell = Math.max(1, Math.ceil(lines.length / maxCells));
	const cells: Cell[] = [];
	for (let start = 0; start < lines.length; start += perCell) {
		const span = lines.slice(start, start + perCell);
		cells.push({ at: start, kind: kindOf(span), tone: strongest(span, findings) });
	}
	return cells;
};
