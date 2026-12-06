import { Button } from "../../system";
import { shortcut } from "../keys/keymap";
import styles from "./Start.module.css";
import { allowsUntracked, type ScopeDraft } from "./scope";
import type { StartMode } from "./use-start-review";

type Props = { draft: ScopeDraft; change: (patch: Partial<ScopeDraft>) => void; pending: StartMode | null; readThrough: () => void };

/** The narrower choices under the Start line: path filter, untracked files, and reading it yourself. */
export const StartOptions = ({ draft, change, pending, readThrough }: Props) => (
	<div className={styles.options}>
		{draft.kind !== "pull-request" && (
			<Button size="sm" variant="quiet" aria-pressed={draft.onlyPaths} onClick={() => change({ onlyPaths: !draft.onlyPaths })}>
				Only certain paths
			</Button>
		)}
		{allowsUntracked(draft.kind) && (
			<Button size="sm" variant="quiet" aria-pressed={draft.includeUntracked} onClick={() => change({ includeUntracked: !draft.includeUntracked })}>
				Include untracked files
			</Button>
		)}
		<Button
			size="sm"
			variant="quiet"
			className={styles.read}
			shortcut={shortcut("readThrough")}
			loading={pending === "read"}
			disabled={draft.kind === "pull-request"}
			onClick={readThrough}
		>
			{pending === "read" ? "Freezing the changes…" : "Read it myself"}
		</Button>
	</div>
);
