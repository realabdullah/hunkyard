import type { ReactNode } from "react";
import { Button } from "../../../system";
import { shortcut } from "../../keys/keymap";
import { fileName, splitPath } from "../model/paths";
import type { FileView } from "../model/review-model";
import styles from "./Lens.module.css";

type LensProps = {
	file: FileView;
	read: boolean;
	busy: boolean;
	toggleRead: (() => void) | null;
	addNote: (() => void) | null;
	closeLens: () => void;
	/** The file's code, or the review's discussion when that is open. */
	children: ReactNode;
	decision: ReactNode;
};

const names = (paths: string[]) => paths.map(fileName).join(", ");

const relation = ({ stop }: FileView) => {
	const uses = stop.uses.length ? `uses ${names(stop.uses)}` : "uses nothing in the change";
	return stop.usedBy.length ? `${uses} · used by ${names(stop.usedBy)}` : uses;
};

/** The docked lens: the file's code at full size, its findings and notes in place, and the decision at the foot. */
export const Lens = ({ file, read, busy, toggleRead, addNote, closeLens, children, decision }: LensProps) => {
	const { dir, name } = splitPath(file.stop.path);
	return (
		<section className={styles.lens} aria-label={`Code for ${file.stop.path}`}>
			<header className={styles.header}>
				<h2 className={styles.title}>
					<code>
						<span className={styles.dir}>{dir}</span>
						{name}
					</code>
				</h2>
				<p className={styles.relation}>{relation(file)}</p>
				{addNote && (
					<Button size="sm" shortcut={shortcut("comment")} onClick={addNote}>
						Note
					</Button>
				)}
				{toggleRead && (
					<Button size="sm" shortcut={shortcut("markRead")} aria-pressed={read} disabled={busy} onClick={toggleRead}>
						{read ? "Read" : "Mark read"}
					</Button>
				)}
				<Button size="sm" shortcut={shortcut("lens")} onClick={closeLens}>
					Map
				</Button>
			</header>
			<div className={styles.body}>{children}</div>
			<footer className={styles.footer}>{decision}</footer>
		</section>
	);
};
