import { diffSections, parseDiffHunks, type ReviewSnapshot } from "@hunkyard/domain";
import { type Ansi, truncateAnsi } from "./ansi";

export type ExcerptLine = {
	kind: "add" | "del" | "context";
	oldLine: number | null;
	newLine: number | null;
	text: string;
	highlighted: boolean;
};

export type DiffExcerpt = {
	hunkHeader: string;
	lines: ExcerptLine[];
};

type RawLine = Omit<ExcerptLine, "highlighted">;

const parseHunkRows = (body: string, oldStart: number, newStart: number): RawLine[] => {
	if (!body) return [];
	const rows: RawLine[] = [];
	let oldNo = oldStart;
	let newNo = newStart;
	for (const line of body.split("\n")) {
		const prefix = line[0];
		if (prefix === "+") {
			rows.push({ kind: "add", oldLine: null, newLine: newNo, text: line.slice(1) });
			newNo += 1;
		} else if (prefix === "-") {
			rows.push({ kind: "del", oldLine: oldNo, newLine: null, text: line.slice(1) });
			oldNo += 1;
		} else if (prefix === " ") {
			rows.push({ kind: "context", oldLine: oldNo, newLine: newNo, text: line.slice(1) });
			oldNo += 1;
			newNo += 1;
		}
	}
	return rows;
};

const findSection = (snapshot: Pick<ReviewSnapshot, "diff" | "changes">, file: string, side: "old" | "new") => {
	const sections = diffSections(snapshot);
	const exact = sections.find((section) => (side === "old" ? section.oldPath : section.newPath) === file);
	return exact ?? sections.find((section) => (section.newPath ?? section.oldPath) === file);
};

export const extractDiffExcerpt = (
	snapshot: Pick<ReviewSnapshot, "diff" | "changes">,
	target: { file: string; line: number; side: "old" | "new" },
	context = 3,
): DiffExcerpt | null => {
	const change = snapshot.changes.find((entry) => (target.side === "old" ? entry.oldPath : entry.newPath) === target.file);
	if (change?.binary) return null;
	const section = findSection(snapshot, target.file, target.side);
	if (!section) return null;
	const radius = Math.max(0, context);
	for (const hunk of parseDiffHunks(section.text).hunks) {
		const rows = parseHunkRows(hunk.body, hunk.oldStart, hunk.newStart);
		const hit = rows.findIndex((row) => (target.side === "old" ? row.oldLine : row.newLine) === target.line);
		if (hit < 0) continue;
		const start = Math.max(0, hit - radius);
		const end = Math.min(rows.length, hit + radius + 1);
		return {
			hunkHeader: hunk.header,
			lines: rows.slice(start, end).map((row, offset) => ({ ...row, highlighted: start + offset === hit })),
		};
	}
	return null;
};

const signOf: Record<ExcerptLine["kind"], string> = { add: "+", del: "-", context: " " };

const styleCode = (ansi: Ansi, line: ExcerptLine, content: string) => {
	if (line.kind === "add") return line.highlighted ? ansi.bold(ansi.green(content)) : ansi.green(content);
	if (line.kind === "del") return line.highlighted ? ansi.bold(ansi.red(content)) : ansi.red(content);
	return line.highlighted ? ansi.bold(content) : ansi.dim(content);
};

export const formatDiffExcerpt = (excerpt: DiffExcerpt, ansi: Ansi, maxWidth?: number): string[] => {
	const numbers = excerpt.lines.map((line) => (line.kind === "del" ? line.oldLine : (line.newLine ?? line.oldLine)));
	const width = Math.max(1, ...numbers.map((value) => String(value ?? "").length));
	return excerpt.lines.map((line, index) => {
		const pointer = line.highlighted ? ansi.bold(ansi.yellow(">")) : " ";
		const lineNumber = String(numbers[index] ?? "").padStart(width);
		const numberLabel = line.highlighted ? ansi.bold(lineNumber) : ansi.gray(lineNumber);
		const body = styleCode(ansi, line, `${signOf[line.kind]} ${line.text}`);
		const rendered = `  ${pointer} ${numberLabel} ${body}`;
		return maxWidth ? truncateAnsi(rendered, maxWidth) : rendered;
	});
};
