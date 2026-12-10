import type { Finding, Interaction, ReviewSession } from "@hunkyard/domain";
import { Fragment, type ReactNode, useMemo, useRef } from "react";
import { useToast } from "../../../system";
import { scopeLabels } from "../../start/scope";
import { useHighlight } from "../code/use-highlight";
import { type DiffRow, rowHolds } from "../model/diff-rows";
import { dismissReasonOf, toneOf } from "../model/findings";
import { downloadHandoff, formatFindingHandoff, type HandoffFormat, handoffFormatMeta, type Note } from "../model/handoff";
import type { FileView, ReviewModel } from "../model/review-model";
import { traceOf } from "../model/trace";
import { CodeLine } from "./CodeLine";
import { FindingNote } from "./FindingNote";
import styles from "./Lens.module.css";
import { NoteCard, NoteComposer, type NoteSpot } from "./LineNotes";
import { useDiffWindow } from "./use-diff-window";

export type NotesOnFile = {
	notes: Note[];
	composing: NoteSpot | null;
	compose: ((spot: NoteSpot) => void) | null;
	save: (spot: NoteSpot, text: string) => Promise<boolean>;
	remove: ((note: Note) => void) | null;
	cancel: () => void;
};

type DiffCodeProps = {
	session: ReviewSession;
	model: ReviewModel;
	file: FileView;
	interaction: Interaction;
	focusedId: string | null;
	showTrace: boolean;
	focus: (findingId: string) => void;
	toggleTrace: () => void;
	notes: NotesOnFile;
	/** The fix and discussion drawn inside the finding in focus. */
	openExtras: ReactNode;
};

const spotOf = (row: DiffRow): NoteSpot | null => {
	if (row.kind === "gap") return null;
	return row.kind === "del" ? { side: "old", line: row.oldNo } : { side: "new", line: row.newNo };
};

const sameSpot = (a: NoteSpot | null, b: NoteSpot | null) => Boolean(a && b && a.side === b.side && a.line === b.line);

const buildEntries = (file: FileView) => {
	const placed = new Set<string>();
	const entries: { row: DiffRow; here: Finding[]; spot: NoteSpot | null }[] = [];
	file.rows.forEach((row, index) => {
		// A bare separator before the first hunk says nothing.
		if (index === 0 && row.kind === "gap" && !row.text) return;
		const here = file.findings.filter((entry) => !placed.has(entry.id) && rowHolds(row, entry.side, entry.line));
		for (const entry of here) placed.add(entry.id);
		entries.push({ row, here, spot: spotOf(row) });
	});
	const elsewhere = file.findings.filter((entry) => !placed.has(entry.id));
	return { entries, elsewhere };
};

/** The file's change with each finding opened at the line it is about, and the reviewer's notes beside theirs. */
export const DiffCode = ({ session, model, file, interaction, focusedId, showTrace, focus, toggleTrace, notes, openExtras }: DiffCodeProps) => {
	const container = useRef<HTMLDivElement>(null);
	const toast = useToast();
	const tokens = useHighlight(session.snapshot, file.stop.path);
	const { entries, elsewhere } = useMemo(() => buildEntries(file), [file]);
	const pr = session.snapshot.pullRequest;
	const scope = pr ? `PR #${pr.number}` : scopeLabels[session.snapshot.scope].phrase;
	const copyFinding = (entry: Finding, format: HandoffFormat) => {
		const text = formatFindingHandoff(entry, file.rows, scope, format);
		const label = handoffFormatMeta[format].label.toLowerCase();
		void navigator.clipboard
			.writeText(text)
			.then(() => toast({ title: `Copied finding (${label})`, description: `${entry.file}:${entry.line}` }))
			.catch(() => toast({ title: "Couldn’t copy to clipboard" }));
	};
	const downloadFinding = (entry: Finding, format: HandoffFormat) => {
		const content = formatFindingHandoff(entry, file.rows, scope, format);
		const slug = entry.file.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-|-$/g, "");
		const base = `hunkyard-${slug}-L${entry.line}`;
		downloadHandoff(content, format, base);
		toast({ title: format === "pdf" ? "Choose ‘Save as PDF’ in the print dialog" : `Downloaded ${base}.${handoffFormatMeta[format].ext}` });
	};
	const pinnedIndex = useMemo(() => {
		if (focusedId) return entries.findIndex((entry) => entry.here.some((item) => item.id === focusedId));
		if (notes.composing?.line !== null && notes.composing) return entries.findIndex((entry) => sameSpot(entry.spot, notes.composing));
		return -1;
	}, [entries, focusedId, notes.composing]);
	const win = useDiffWindow(container, entries.length, pinnedIndex);

	const finding = (entry: Finding) => (
		<FindingNote
			key={entry.id}
			finding={entry}
			status={model.status(entry)}
			reason={dismissReasonOf(interaction, model.runId, entry)}
			trace={traceOf(session, entry)}
			comparison={
				interaction.comparisons.find((comparison) => comparison.runId === model.runId && comparison.newFindingId === entry.id)?.outcome ?? null
			}
			open={entry.id === focusedId}
			showTrace={showTrace}
			onFocus={() => focus(entry.id)}
			onToggleTrace={toggleTrace}
			onCopy={(format) => copyFinding(entry, format)}
			onDownload={(format) => downloadFinding(entry, format)}
		>
			{entry.id === focusedId && openExtras}
		</FindingNote>
	);
	const notesAt = (spot: NoteSpot) => (
		<>
			{notes.notes
				.filter((note) => sameSpot(note, spot))
				.map((note) => (
					<NoteCard key={note.id} note={note} remove={notes.remove && (() => notes.remove?.(note))} />
				))}
			{sameSpot(notes.composing, spot) && <NoteComposer spot={spot} save={(text) => notes.save(spot, text)} cancel={notes.cancel} />}
		</>
	);
	const visible = entries.slice(win.start, win.end);
	const fileSpot: NoteSpot = { side: "new", line: null };
	return (
		<div ref={container}>
			{elsewhere.length > 0 && (
				<section className={styles.elsewhere} aria-label="Findings outside the changed lines">
					{elsewhere.map(finding)}
				</section>
			)}
			{notesAt(fileSpot)}
			{entries.length ? (
				<>
					{win.topPad > 0 && <div style={{ height: win.topPad }} aria-hidden="true" />}
					{visible.map(({ row, here, spot }) => (
						<Fragment key={row.id}>
							<CodeLine
								row={row}
								tokens={tokens}
								tone={here[0] ? toneOf[here[0].severity] : null}
								onNote={spot && notes.compose ? () => notes.compose?.(spot) : null}
							/>
							{here.map(finding)}
							{spot && notesAt(spot)}
						</Fragment>
					))}
					{win.bottomPad > 0 && <div style={{ height: win.bottomPad }} aria-hidden="true" />}
				</>
			) : (
				<p className={styles.empty}>{file.stop.status === "D" ? "This file was deleted." : "No text change to show; the file may be binary."}</p>
			)}
		</div>
	);
};
