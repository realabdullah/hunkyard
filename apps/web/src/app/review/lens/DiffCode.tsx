import type { Finding, Interaction, ReviewSession } from "@hunkyard/domain";
import { Fragment, type ReactNode } from "react";
import { useHighlight } from "../code/use-highlight";
import { type DiffRow, rowHolds } from "../model/diff-rows";
import { dismissReasonOf, toneOf } from "../model/findings";
import type { Note } from "../model/handoff";
import type { FileView, ReviewModel } from "../model/review-model";
import { traceOf } from "../model/trace";
import { CodeLine } from "./CodeLine";
import { FindingNote } from "./FindingNote";
import styles from "./Lens.module.css";
import { NoteCard, NoteComposer, type NoteSpot } from "./LineNotes";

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

/** The file's change with each finding opened at the line it is about, and the reviewer's notes beside theirs. */
export const DiffCode = ({ session, model, file, interaction, focusedId, showTrace, focus, toggleTrace, notes, openExtras }: DiffCodeProps) => {
	const tokens = useHighlight(session.snapshot, file.stop.path);
	const placed = new Set<string>();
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
	const rows = file.rows.map((row, index) => {
		// A bare separator before the first hunk says nothing.
		if (index === 0 && row.kind === "gap" && !row.text) return null;
		const here = file.findings.filter((entry) => !placed.has(entry.id) && rowHolds(row, entry.side, entry.line));
		for (const entry of here) placed.add(entry.id);
		const spot = spotOf(row);
		return (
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
		);
	});
	const elsewhere = file.findings.filter((entry) => !placed.has(entry.id));
	const fileSpot: NoteSpot = { side: "new", line: null };
	return (
		<>
			{elsewhere.length > 0 && (
				<section className={styles.elsewhere} aria-label="Findings outside the changed lines">
					{elsewhere.map(finding)}
				</section>
			)}
			{notesAt(fileSpot)}
			{file.rows.length ? (
				rows
			) : (
				<p className={styles.empty}>{file.stop.status === "D" ? "This file was deleted." : "No text change to show; the file may be binary."}</p>
			)}
		</>
	);
};
