import type { AgentId, ReviewSession } from "@hunkyard/domain";
import { useState } from "react";
import { Button, Dialog } from "../../system";
import type { RerunInput } from "../api/review-actions";
import { buildReviewOptions, modeOf, type ReviewerMode, ReviewerPicker, selectedSpecialistsOf } from "../start/ReviewerPicker";
import styles from "./VerdictDialog.module.css";

type RecaptureProps = {
	recapture: boolean;
	session: ReviewSession;
	scope: string;
	close: () => void;
	rerun: (input: RerunInput) => Promise<boolean>;
};

/** Configures specialists, verifier and optional recapture paths before starting another review run. */
export const RecaptureDialog = ({ recapture, session, scope, close, rerun }: RecaptureProps) => {
	const currentOptions = session.plan?.options;
	const planned = session.plan?.agents.map((route) => route.id);
	const [mode, setMode] = useState<ReviewerMode>(() => modeOf(currentOptions));
	const [selected, setSelected] = useState<Set<AgentId>>(() => new Set(selectedSpecialistsOf(currentOptions, planned)));
	const [verify, setVerify] = useState(currentOptions?.verify ?? true);
	const [paths, setPaths] = useState("");
	const [saving, setSaving] = useState(false);

	const toggleSpecialist = (id: AgentId) => {
		setSelected((current) => {
			const next = new Set(current);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	};

	const emptyCustom = mode === "custom" && selected.size === 0;

	const submit = async () => {
		setSaving(true);
		const list = recapture
			? paths
					.split(/[\n,]/)
					.map((path) => path.trim())
					.filter(Boolean)
			: [];
		const review = buildReviewOptions(currentOptions, mode, selected, verify);
		const started = await rerun({ recapture, ...(list.length ? { paths: list } : {}), review });
		setSaving(false);
		if (started) close();
	};

	const title = recapture ? "Capture again and review" : "Review the same code again";
	const description = recapture
		? `Freezes your current ${scope} as a new snapshot and reviews it with your chosen specialists. Findings are matched with this run, and your decisions carry over.`
		: "Reviews the same frozen snapshot with your chosen specialists and verifier. Earlier runs keep their own evidence.";

	return (
		<Dialog
			open
			onClose={close}
			size="md"
			title={title}
			description={description}
			actions={
				<>
					<Button variant="quiet" onClick={close}>
						Cancel
					</Button>
					<Button variant="primary" loading={saving} disabled={emptyCustom} onClick={() => void submit()}>
						{recapture ? "Capture and review" : "Start review"}
					</Button>
				</>
			}
		>
			<div className={styles.form}>
				<ReviewerPicker mode={mode} setMode={setMode} selected={selected} toggle={toggleSpecialist} verify={verify} setVerify={setVerify} />
				{recapture && (
					<label className={styles.form}>
						<span className={styles.hint}>Only these paths, one per line (leave empty for the whole scope)</span>
						<textarea className={styles.summary} rows={3} value={paths} onChange={(event) => setPaths(event.target.value)} />
					</label>
				)}
			</div>
		</Dialog>
	);
};
