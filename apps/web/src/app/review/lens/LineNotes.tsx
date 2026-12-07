import { useEffect, useRef, useState } from "react";
import { Button, IconButton } from "../../../system";
import type { Note } from "../model/handoff";
import styles from "./LineNotes.module.css";

export type NoteSpot = { side: "old" | "new"; line: number | null };

/** One of the reviewer's own notes, at its line or on the whole file. */
export const NoteCard = ({ note, remove }: { note: Note; remove: (() => void) | null }) => (
	<div className={styles.note}>
		<p className={styles.who}>
			<b>You</b>
			{note.line === null ? "on this file" : `line ${note.line}`}
		</p>
		<p className={styles.text}>{note.text}</p>
		{remove && <IconButton icon="trash" label="Delete note" size="sm" className={styles.remove} onClick={remove} />}
	</div>
);

/** Writes a note at a spot; ⌘↵ saves and Esc lets it go. */
export const NoteComposer = ({ spot, save, cancel }: { spot: NoteSpot; save: (text: string) => Promise<boolean>; cancel: () => void }) => {
	const [text, setText] = useState("");
	const [saving, setSaving] = useState(false);
	const input = useRef<HTMLTextAreaElement>(null);
	useEffect(() => input.current?.focus(), []);
	const submit = () => {
		if (!text.trim() || saving) return;
		setSaving(true);
		void save(text.trim()).finally(() => setSaving(false));
	};
	return (
		<form
			className={styles.composer}
			onSubmit={(event) => {
				event.preventDefault();
				submit();
			}}
		>
			<textarea
				ref={input}
				className={styles.input}
				rows={2}
				maxLength={4000}
				value={text}
				aria-label={spot.line === null ? "Note on this file" : `Note on line ${spot.line}`}
				placeholder={spot.line === null ? "A note on this file…" : `A note on line ${spot.line}…`}
				onChange={(event) => setText(event.target.value)}
				onKeyDown={(event) => {
					if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
						event.preventDefault();
						submit();
					}
					if (event.key === "Escape") cancel();
				}}
			/>
			<div className={styles.actions}>
				<Button size="sm" variant="primary" type="submit" shortcut={["mod", "enter"]} loading={saving} disabled={!text.trim()}>
					Add note
				</Button>
				<Button size="sm" variant="quiet" shortcut={["Esc"]} onClick={cancel}>
					Cancel
				</Button>
				<span className={styles.local}>Saved on this machine.</span>
			</div>
		</form>
	);
};
