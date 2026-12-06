import type { DismissReason, Finding, FindingStatus } from "@hunkyard/domain";
import { useEffect } from "react";
import { Button, Kbd } from "../../../system";
import { shortcut } from "../../keys/keymap";
import { dismissReasons, isSettled } from "../model/findings";
import styles from "./Lens.module.css";

type DecisionProps = {
	finding: Finding | null;
	status: FindingStatus | null;
	live: boolean;
	busy: boolean;
	dismissing: boolean;
	setDismissing: (value: boolean) => void;
	accept: () => void;
	dismiss: (reason: DismissReason) => void;
	reopen: () => void;
};

/** While the reason picker is open, 1–5 pick a reason and Esc closes it. */
const useReasonKeys = (dismissing: boolean, dismiss: (reason: DismissReason) => void, cancel: () => void) => {
	useEffect(() => {
		if (!dismissing) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.metaKey || event.ctrlKey || event.altKey) return;
			const reason = dismissReasons[Number(event.key) - 1];
			if (event.key === "Escape") cancel();
			else if (reason) dismiss(reason.id);
			else return;
			event.preventDefault();
			event.stopPropagation();
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () => window.removeEventListener("keydown", onKeyDown, true);
	}, [dismissing, dismiss, cancel]);
};

/** The decision for the finding in focus: accept or dismiss with a reason, or reopen one already decided. */
export const DecisionBar = ({ finding, status, live, busy, dismissing, setDismissing, accept, dismiss, reopen }: DecisionProps) => {
	useReasonKeys(dismissing, dismiss, () => setDismissing(false));
	if (live) return <p className={styles.wait}>Decisions open once the reviewers finish.</p>;
	if (!finding || !status) return <p className={styles.wait}>No finding in focus. Read the file, then mark it read.</p>;
	if (dismissing)
		return (
			<fieldset className={styles.reasons} disabled={busy}>
				<legend className={styles.reasonsLegend}>Dismiss because it’s…</legend>
				{dismissReasons.map((reason, index) => (
					<button key={reason.id} type="button" className={styles.reason} onClick={() => dismiss(reason.id)}>
						<Kbd keys={[String(index + 1)]} decorative />
						{reason.label}
					</button>
				))}
				<Button size="sm" variant="quiet" shortcut={["Esc"]} onClick={() => setDismissing(false)}>
					Cancel
				</Button>
			</fieldset>
		);
	if (isSettled(status))
		return (
			<div className={styles.actions}>
				<Button shortcut={shortcut("undo")} loading={busy} onClick={reopen}>
					Reopen
				</Button>
			</div>
		);
	return (
		<div className={styles.actions}>
			<Button variant="primary" shortcut={shortcut("accept")} loading={busy} onClick={accept}>
				Accept
			</Button>
			<Button shortcut={shortcut("dismiss")} disabled={busy} onClick={() => setDismissing(true)}>
				Dismiss
			</Button>
		</div>
	);
};
