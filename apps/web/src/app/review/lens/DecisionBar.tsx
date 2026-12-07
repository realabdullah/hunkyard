import type { DismissReason, Finding, FindingStatus } from "@hunkyard/domain";
import { useEffect } from "react";
import { Button, Kbd } from "../../../system";
import { shortcut } from "../../keys/keymap";
import { dismissReasons, isSettled } from "../model/findings";
import type { FixState } from "../use-fix";
import styles from "./Lens.module.css";

type DecisionProps = {
	finding: Finding | null;
	status: FindingStatus | null;
	/** Why decisions are closed: a run in progress or an older run. */
	locked: "live" | "historical" | null;
	busy: boolean;
	fix: FixState;
	fixable: boolean;
	dismissing: boolean;
	setDismissing: (value: boolean) => void;
	accept: () => void;
	dismiss: (reason: DismissReason) => void;
	reopen: () => void;
	discuss: () => void;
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

const lockedText = {
	live: "Decisions open once the reviewers finish.",
	historical: "An older run, kept as it was. Decisions happen on the latest run.",
};

/** The next act on the fix in the lens: approve what is shown, write it to disk, or close it once it is done. */
const FixActions = ({ fix }: { fix: FixState }) => {
	const saving = fix.working === "saving";
	if (fix.step === "preview")
		return (
			<div className={styles.actions}>
				<Button variant="primary" shortcut={shortcut("approve")} loading={saving} disabled={!fix.effects} onClick={fix.approve}>
					Approve
				</Button>
				<Button shortcut={shortcut("close")} onClick={fix.close}>
					Cancel
				</Button>
			</div>
		);
	if (fix.step === "approved")
		return (
			<div className={styles.actions}>
				<Button variant="primary" shortcut={shortcut("apply")} loading={saving} onClick={fix.apply}>
					{fix.patch?.isolated ? "Apply in a worktree" : "Apply to my file"}
				</Button>
				<Button shortcut={shortcut("close")} onClick={fix.close}>
					Cancel
				</Button>
			</div>
		);
	return (
		<div className={styles.actions}>
			<Button shortcut={shortcut("close")} disabled={fix.working === "drafting"} onClick={fix.close}>
				Close the fix
			</Button>
		</div>
	);
};

/** The decision for the finding in focus: accept, fix or dismiss with a reason, or reopen one already decided. */
export const DecisionBar = (props: DecisionProps) => {
	const { finding, status, locked, busy, fix, fixable, dismissing, setDismissing, accept, dismiss, reopen, discuss } = props;
	useReasonKeys(dismissing, dismiss, () => setDismissing(false));
	if (locked) return <p className={styles.wait}>{lockedText[locked]}</p>;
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
	if (fix.open && fix.step !== "applied") return <FixActions fix={fix} />;
	if (isSettled(status))
		return (
			<div className={styles.actions}>
				<Button shortcut={shortcut("undo")} loading={busy} onClick={reopen}>
					Reopen
				</Button>
				{fix.open && (
					<Button shortcut={shortcut("close")} onClick={fix.close}>
						Close the fix
					</Button>
				)}
			</div>
		);
	return (
		<div className={styles.actions}>
			<Button variant="primary" shortcut={shortcut("accept")} loading={busy} onClick={accept}>
				Accept
			</Button>
			{fixable && (
				<Button shortcut={shortcut("fix")} disabled={busy} onClick={fix.start}>
					Fix
				</Button>
			)}
			<Button shortcut={shortcut("dismiss")} disabled={busy} onClick={() => setDismissing(true)}>
				Dismiss
			</Button>
			<Button variant="quiet" shortcut={shortcut("discuss")} className={styles.pushEnd} onClick={discuss}>
				Discuss
			</Button>
		</div>
	);
};
