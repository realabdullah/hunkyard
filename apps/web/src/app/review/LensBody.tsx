import type { Finding, Interaction, ReviewSession } from "@hunkyard/domain";
import { DiffCode, type NotesOnFile } from "./lens/DiffCode";
import { FixPanel } from "./lens/FixPanel";
import { Thread } from "./lens/Thread";
import type { FileView, ReviewModel } from "./model/review-model";
import styles from "./ReviewWorkspace.module.css";
import type { FixState } from "./use-fix";
import type { ThreadState } from "./use-thread";

type LensBodyProps = {
	session: ReviewSession;
	interaction: Interaction;
	model: ReviewModel;
	file: FileView;
	focused: Finding | null;
	showTrace: boolean;
	focus: (findingId: string) => void;
	toggleTrace: () => void;
	notes: NotesOnFile;
	fix: FixState;
	thread: ThreadState;
	talking: "finding" | "review" | null;
	stopTalking: () => void;
};

/** What the lens shows: the review's discussion when that is open, otherwise the file's code with the fix and discussion in the finding. */
export const LensBody = ({
	session,
	interaction,
	model,
	file,
	focused,
	showTrace,
	focus,
	toggleTrace,
	notes,
	fix,
	thread,
	talking,
	stopTalking,
}: LensBodyProps) => {
	if (talking === "review")
		return (
			<div className={styles.reviewThread}>
				<Thread thread={thread} target={session.target} about="review" close={stopTalking} />
			</div>
		);
	const others = file.findings.filter((other) => other.id !== focused?.id);
	return (
		<DiffCode
			session={session}
			model={model}
			file={file}
			interaction={interaction}
			focusedId={focused?.id ?? null}
			showTrace={showTrace}
			focus={focus}
			toggleTrace={toggleTrace}
			notes={notes}
			openExtras={
				<>
					{fix.open && <FixPanel fix={fix} others={others} model={session.target.model} />}
					{talking === "finding" && <Thread thread={thread} target={session.target} about="finding" close={stopTalking} />}
				</>
			}
		/>
	);
};
