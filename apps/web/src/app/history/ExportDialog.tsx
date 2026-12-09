import { useState } from "react";
import { Button, Dialog, Icon, Switch, useToast } from "../../system";
import { errorMessage } from "../api/client";
import { exportSession } from "../api/settings-actions";

type Props = {
	sessionId: string;
	title: string;
	onClose: () => void;
};

/** Downloads a local JSON export of one review, redacted by default unless the user opts in to source. */
export const ExportDialog = ({ sessionId, title, onClose }: Props) => {
	const push = useToast();
	const [includeSource, setIncludeSource] = useState(false);
	const [busy, setBusy] = useState(false);

	const download = async () => {
		setBusy(true);
		try {
			const data = await exportSession(sessionId, includeSource);
			const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
			const link = document.createElement("a");
			link.href = url;
			link.download = `hunkyard-${sessionId}${includeSource ? "-source" : "-diagnostic"}.json`;
			link.click();
			window.setTimeout(() => URL.revokeObjectURL(url), 1000);
			push({ title: includeSource ? "Exported with source code" : "Exported diagnostic JSON" });
			onClose();
		} catch (cause) {
			push({ tone: "high", title: "Couldn’t export review", description: errorMessage(cause, "Try again.") });
		} finally {
			setBusy(false);
		}
	};

	return (
		<Dialog
			open
			size="sm"
			title="Export review"
			description={`Saves ${title} as a local JSON file. By default it is a redacted diagnostic export without your code.`}
			onClose={onClose}
			actions={
				<>
					<Button variant="quiet" disabled={busy} onClick={onClose}>
						Cancel
					</Button>
					<Button variant="primary" icon={<Icon name="download" size={14} />} loading={busy} onClick={() => void download()}>
						Download JSON
					</Button>
				</>
			}
		>
			<div style={{ display: "grid", gap: "var(--space-3)" }}>
				<Switch
					checked={includeSource}
					onChange={(event) => setIncludeSource(event.target.checked)}
					label="Include source code and instructions"
					description="May contain private code or secrets. Only share it with people you trust."
				/>
				<p style={{ fontSize: "var(--text-xs)", color: "var(--ink-3)" }}>Exports never leave your machine unless you send the file somewhere.</p>
			</div>
		</Dialog>
	);
};
