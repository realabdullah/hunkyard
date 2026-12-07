import type { Interaction, ReviewSession } from "@hunkyard/domain";
import { useCallback, useMemo, useState } from "react";
import type { NotesOnFile } from "./lens/DiffCode";
import type { NoteSpot } from "./lens/LineNotes";
import type { Note, Verdict } from "./model/handoff";
import type { ReviewState } from "./use-review";

type ReadThroughArgs = { session: ReviewSession; interaction: Interaction; path: string | null; editable: boolean; save: ReviewState["readThrough"] };

/** The reviewer's own pass over the snapshot: notes at lines or on files, and the verdict handed to the coding agent. */
export const useReadThrough = ({ session, interaction, path, editable, save }: ReadThroughArgs) => {
	const [composing, setComposing] = useState<(NoteSpot & { path: string }) | null>(null);
	const snapshotId = session.snapshot.id;
	const pass = interaction.walkthrough;
	const notes = useMemo(() => pass.notes.filter((note) => note.snapshotId === snapshotId), [pass.notes, snapshotId]);
	const verdict = pass.verdicts.filter((entry) => entry.snapshotId === snapshotId).at(-1) ?? null;

	const saveNote = useCallback(
		async (spot: NoteSpot, text: string) => {
			if (!path) return false;
			const saved = await save({ action: "note", snapshotId, path, side: spot.side, line: spot.line, text }, "Couldn’t save the note");
			if (saved) setComposing(null);
			return saved;
		},
		[path, save, snapshotId],
	);
	const compose = useCallback(
		(spot: NoteSpot) => {
			if (path) setComposing({ ...spot, path });
		},
		[path],
	);
	const removeNote = useCallback((note: Note) => void save({ action: "remove-note", noteId: note.id }, "Couldn’t delete the note"), [save]);
	const finish = useCallback(
		(decision: Verdict, handoff: string) => save({ action: "verdict", snapshotId, decision, handoff }, "Couldn’t save the verdict"),
		[save, snapshotId],
	);

	const onFile: NotesOnFile = {
		notes: notes.filter((note) => note.path === path),
		composing: composing?.path === path ? composing : null,
		compose: editable ? compose : null,
		save: saveNote,
		remove: editable ? removeNote : null,
		cancel: () => setComposing(null),
	};
	return { notes, verdict, onFile, compose: editable ? compose : null, finish };
};
