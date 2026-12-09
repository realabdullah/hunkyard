import { Button } from "../../system";
import styles from "./Start.module.css";
import { allowsUntracked, type ScopeDraft } from "./scope";

type Props = { draft: ScopeDraft; change: (patch: Partial<ScopeDraft>) => void };

/** The narrower choices under the tokens: path filter and untracked files. */
export const StartOptions = ({ draft, change }: Props) => {
	const pathsAllowed = draft.kind !== "pull-request";
	const untrackedAllowed = allowsUntracked(draft.kind);
	if (!pathsAllowed && !untrackedAllowed) return null;
	return (
		<div className={styles.options}>
			{pathsAllowed && (
				<Button size="sm" variant="quiet" aria-pressed={draft.onlyPaths} onClick={() => change({ onlyPaths: !draft.onlyPaths })}>
					Only certain paths
				</Button>
			)}
			{untrackedAllowed && (
				<Button size="sm" variant="quiet" aria-pressed={draft.includeUntracked} onClick={() => change({ includeUntracked: !draft.includeUntracked })}>
					Include untracked files
				</Button>
			)}
		</div>
	);
};
