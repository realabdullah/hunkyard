import type { Interaction, ReviewSession } from "@hunkyard/domain";
import type { ReactNode } from "react";
import { Button } from "../../../system";
import { shortcut } from "../../keys/keymap";
import { fileName, splitPath } from "../model/paths";
import type { FileView, ReviewModel } from "../model/review-model";
import { DiffCode } from "./DiffCode";
import styles from "./Lens.module.css";

type LensProps = {
	session: ReviewSession;
	interaction: Interaction;
	model: ReviewModel;
	file: FileView;
	focusedId: string | null;
	showTrace: boolean;
	busy: boolean;
	focus: (findingId: string) => void;
	toggleTrace: () => void;
	toggleRead: () => void;
	closeLens: () => void;
	decision: ReactNode;
};

const names = (paths: string[]) => paths.map(fileName).join(", ");

const relation = ({ stop }: FileView) => {
	const uses = stop.uses.length ? `uses ${names(stop.uses)}` : "uses nothing in the change";
	return stop.usedBy.length ? `${uses} · used by ${names(stop.usedBy)}` : uses;
};

/** The docked lens: the file's code at full size, its findings in place, and the decision at the foot. */
export const Lens = ({
	session,
	interaction,
	model,
	file,
	focusedId,
	showTrace,
	busy,
	focus,
	toggleTrace,
	toggleRead,
	closeLens,
	decision,
}: LensProps) => {
	const { dir, name } = splitPath(file.stop.path);
	const read = model.read.has(file.stop.path);
	return (
		<section className={styles.lens} aria-label={`Lens on ${file.stop.path}`}>
			<header className={styles.header}>
				<h2 className={styles.title}>
					<code>
						<span className={styles.dir}>{dir}</span>
						{name}
					</code>
				</h2>
				<p className={styles.relation}>{relation(file)}</p>
				<Button size="sm" shortcut={shortcut("markRead")} aria-pressed={read} disabled={busy} onClick={toggleRead}>
					{read ? "Read" : "Mark read"}
				</Button>
				<Button size="sm" shortcut={shortcut("lens")} onClick={closeLens}>
					Map
				</Button>
			</header>
			<div className={styles.body}>
				<DiffCode
					session={session}
					model={model}
					file={file}
					interaction={interaction}
					focusedId={focusedId}
					showTrace={showTrace}
					focus={focus}
					toggleTrace={toggleTrace}
				/>
			</div>
			<footer className={styles.footer}>{decision}</footer>
		</section>
	);
};
