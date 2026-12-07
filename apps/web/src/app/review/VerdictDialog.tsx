import { useState } from "react";
import { Button, Dialog, Segmented, useToast } from "../../system";
import { buildHandoff, type Verdict } from "./model/handoff";
import styles from "./VerdictDialog.module.css";

type VerdictProps = {
	open: boolean;
	close: () => void;
	input: Omit<Parameters<typeof buildHandoff>[0], "verdict" | "summary">;
	unread: number;
	undecided: number;
	finish: (decision: Verdict, handoff: string) => Promise<boolean>;
};

const copy = async (text: string) => {
	try {
		await navigator.clipboard.writeText(text);
		return true;
	} catch (cause) {
		console.warn("Clipboard refused the handoff", cause);
		return false;
	}
};

/** Finishing the review: approve, or request changes with a message the coding agent can act on, copied and saved. */
export const VerdictDialog = ({ open, close, input, unread, undecided, finish }: VerdictProps) => {
	const asks = input.notes.length + input.accepted.length;
	const [verdict, setVerdict] = useState<Verdict>(asks ? "request-changes" : "approve");
	const [summary, setSummary] = useState("");
	const [saving, setSaving] = useState(false);
	const toast = useToast();
	const handoff = buildHandoff({ ...input, verdict, summary });
	const empty = verdict === "request-changes" && !asks && !summary.trim();
	const left = [
		unread ? `${unread} file${unread === 1 ? "" : "s"} not marked read` : null,
		undecided ? `${undecided} finding${undecided === 1 ? "" : "s"} undecided` : null,
	].filter(Boolean);

	const submit = async () => {
		setSaving(true);
		// Copy first: the clipboard needs the click's activation, which the save would outlast.
		const copied = await copy(handoff);
		const saved = await finish(verdict, handoff);
		setSaving(false);
		if (!saved) return;
		close();
		toast({
			title: copied ? "Copied for your coding agent" : "Saved, but copying failed",
			description: copied ? "Paste it where the agent works." : "Open the verdict again to copy it.",
		});
	};

	return (
		<Dialog
			open={open}
			onClose={close}
			size="lg"
			title="Finish the review"
			description={left.length ? `Still open: ${left.join(" and ")}.` : "Every file read and every finding decided."}
			actions={
				<>
					<Button variant="quiet" onClick={close}>
						Keep reviewing
					</Button>
					<Button variant="primary" shortcut={["mod", "enter"]} loading={saving} disabled={empty} onClick={() => void submit()}>
						Save and copy
					</Button>
				</>
			}
		>
			<form
				className={styles.form}
				onSubmit={(event) => {
					event.preventDefault();
					if (!empty) void submit();
				}}
			>
				<Segmented
					label="Verdict"
					value={verdict}
					onChange={setVerdict}
					options={[
						{ value: "request-changes", label: `Request changes · ${asks}` },
						{ value: "approve", label: "Approve" },
					]}
				/>
				<textarea
					className={styles.summary}
					aria-label="Summary for the agent"
					placeholder={verdict === "approve" ? "Anything to tell the agent (optional)" : "The overall direction, before the points (optional)"}
					maxLength={8000}
					value={summary}
					onChange={(event) => setSummary(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !empty) {
							event.preventDefault();
							void submit();
						}
					}}
				/>
				{empty && <p className={styles.hint}>Accept a finding, add a note or write a summary so the agent knows what to change.</p>}
				<section className={styles.preview} aria-label="Message for the agent">
					<h3>Message for the agent</h3>
					<pre>{handoff}</pre>
				</section>
			</form>
		</Dialog>
	);
};
