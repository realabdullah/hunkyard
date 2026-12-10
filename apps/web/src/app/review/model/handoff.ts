import { formatHandoffPrompt, type HandoffPromptItem } from "@hunkyard/core/handoff";
import type { Finding, Walkthrough } from "@hunkyard/domain";
import type { DiffRow } from "./diff-rows";

export type Note = Walkthrough["notes"][number];
export type Verdict = "approve" | "request-changes";

type HandoffInput = {
	/** Changed files in route order. */
	files: { path: string; rows: DiffRow[] }[];
	notes: Note[];
	/** Findings the reviewer accepted and has not fixed: real problems the agent should change. */
	accepted: Finding[];
	verdict: Verdict;
	summary: string;
};

const codeAt = (rows: DiffRow[], line: number | null, side: "old" | "new") => {
	if (line === null) return null;
	const row = rows.find((entry) =>
		side === "old"
			? entry.kind !== "add" && entry.kind !== "gap" && entry.oldNo === line
			: entry.kind !== "del" && entry.kind !== "gap" && entry.newNo === line,
	);
	return row?.text.trim() || null;
};

/**
 * The message handed to the coding agent: accepted findings and the reviewer's notes, grouped by file in route order
 * with the exact line each points at, so the agent can act without opening the browser.
 */
export const buildHandoff = ({ files, notes, accepted, verdict, summary }: HandoffInput) => {
	const rowsByPath = new Map(files.map((file) => [file.path, file.rows]));
	const items: HandoffPromptItem[] = [
		...accepted.map((finding) => {
			const separator = /[.!?]$/.test(finding.title.trim()) ? " " : ". ";
			return {
				file: finding.file,
				line: finding.line,
				side: finding.side,
				snippet: codeAt(rowsByPath.get(finding.file) ?? [], finding.line, finding.side) ?? finding.evidence,
				text: `${finding.title.trim()}${separator}${finding.recommendation.trim()}`,
			};
		}),
		...notes.map((note) => ({
			file: note.path,
			line: note.line,
			side: note.side,
			snippet: codeAt(rowsByPath.get(note.path) ?? [], note.line, note.side),
			text: note.text,
		})),
	];
	return formatHandoffPrompt({
		files: files.map((file) => file.path),
		items,
		verdict,
		summary,
	});
};
