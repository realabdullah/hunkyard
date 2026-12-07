import { useState } from "react";
import { Button, Dialog } from "../../system";
import styles from "./VerdictDialog.module.css";

type RecaptureProps = { close: () => void; scope: string; rerun: (recapture: { paths?: string[] }) => Promise<boolean> };

/** Freezes the scope again, optionally only some paths, and reviews the new snapshot; earlier runs keep their own evidence. */
export const RecaptureDialog = ({ close, scope, rerun }: RecaptureProps) => {
	const [paths, setPaths] = useState("");
	const [saving, setSaving] = useState(false);
	const submit = async () => {
		setSaving(true);
		const list = paths
			.split(/[\n,]/)
			.map((path) => path.trim())
			.filter(Boolean);
		const started = await rerun(list.length ? { paths: list } : {});
		setSaving(false);
		if (started) close();
	};
	return (
		<Dialog
			open
			onClose={close}
			title="Capture again and review"
			description={`Freezes your current ${scope} as a new snapshot and reviews it with today’s settings. Findings are matched with this run, and your decisions carry over.`}
			actions={
				<>
					<Button variant="quiet" onClick={close}>
						Cancel
					</Button>
					<Button variant="primary" loading={saving} onClick={() => void submit()}>
						Capture and review
					</Button>
				</>
			}
		>
			<label className={styles.form}>
				<span className={styles.hint}>Only these paths, one per line (leave empty for the whole scope)</span>
				<textarea className={styles.summary} rows={3} value={paths} onChange={(event) => setPaths(event.target.value)} />
			</label>
		</Dialog>
	);
};
