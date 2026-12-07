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

type Item = { line: number | null; side: "old" | "new"; text: string };

const longest = 100;

const codeAt = (rows: DiffRow[], { line, side }: Item) => {
	if (line === null) return null;
	const row = rows.find((entry) =>
		side === "old"
			? entry.kind !== "add" && entry.kind !== "gap" && entry.oldNo === line
			: entry.kind !== "del" && entry.kind !== "gap" && entry.newNo === line,
	);
	const code = row?.text.trim();
	if (!code) return null;
	return code.length > longest ? `${code.slice(0, longest)}…` : code;
};

const bullet = (rows: DiffRow[], item: Item) => {
	const where = item.line === null ? "Whole file" : `Line ${item.line}${item.side === "old" ? " (removed)" : ""}`;
	const code = codeAt(rows, item);
	return `- ${where}${code ? ` \`${code.replace(/`/g, "'")}\`` : ""}: ${item.text.replace(/\n/g, "\n  ")}`;
};

const itemsOf = (path: string, notes: Note[], accepted: Finding[]): Item[] => [
	...accepted
		.filter((finding) => finding.file === path)
		.map((finding) => ({ line: finding.line, side: finding.side, text: `${finding.title}. ${finding.recommendation}` })),
	...notes.filter((note) => note.path === path),
];

/**
 * The message handed to the coding agent: accepted findings and the reviewer's notes, grouped by file in route order
 * with the exact line each points at, so the agent can act without opening the browser.
 */
export const buildHandoff = ({ files, notes, accepted, verdict, summary }: HandoffInput) => {
	const count = `${files.length} file${files.length === 1 ? "" : "s"}`;
	const intro = summary.trim();
	if (verdict === "approve") return [`I reviewed your changes (${count}) and approve them.`, intro].filter(Boolean).join("\n\n");
	const sections = files.flatMap(({ path, rows }) => {
		const items = itemsOf(path, notes, accepted).sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
		return items.length ? [[`## ${path}`, ...items.map((item) => bullet(rows, item))].join("\n")] : [];
	});
	return [
		`I reviewed your changes (${count}) and need the following changes before I accept them.`,
		intro,
		...sections,
		"Change only what these points ask for. When you are done, list which you addressed and anything you could not.",
	]
		.filter(Boolean)
		.join("\n\n");
};
