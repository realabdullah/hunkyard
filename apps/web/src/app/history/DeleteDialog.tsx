import { useState } from "react";
import { Button, Dialog, Icon, useToast } from "../../system";
import { errorMessage } from "../api/client";
import { deleteSession } from "../api/settings-actions";

type Props = {
	sessionId: string;
	revision: number;
	title: string;
	runCount?: number;
	onClose: () => void;
	onDeleted: () => void;
};

/** Permanently deletes one saved review and its unreferenced snapshots; keeps initial focus on the safe cancel button. */
export const DeleteDialog = ({ sessionId, revision, title, runCount, onClose, onDeleted }: Props) => {
	const push = useToast();
	const [busy, setBusy] = useState(false);

	const confirm = async () => {
		setBusy(true);
		try {
			await deleteSession(sessionId, revision);
			push({ title: "Review deleted" });
			onDeleted();
		} catch (cause) {
			push({ tone: "high", title: "Couldn’t delete review", description: errorMessage(cause, "Try again.") });
		} finally {
			setBusy(false);
		}
	};

	const runsPhrase = runCount && runCount > 1 ? `all ${runCount} saved runs` : "the saved run";

	return (
		<Dialog
			open
			size="sm"
			title="Delete this review?"
			description={title}
			onClose={onClose}
			actions={
				<>
					<Button variant="secondary" disabled={busy} onClick={onClose}>
						Keep it
					</Button>
					<Button variant="danger" icon={<Icon name="trash" size={14} />} loading={busy} onClick={() => void confirm()}>
						Permanently delete
					</Button>
				</>
			}
		>
			<p style={{ fontSize: "var(--text-md)", lineHeight: "var(--leading-prose)", color: "var(--ink-2)" }}>
				This removes {runsPhrase}, findings, notes and unreferenced snapshots for this review. It can’t be undone.{" "}
				<strong style={{ color: "var(--ink)", fontWeight: "var(--weight-strong)" }}>Your repository files are not touched.</strong>
			</p>
		</Dialog>
	);
};
