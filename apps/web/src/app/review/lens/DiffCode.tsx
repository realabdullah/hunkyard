import type { Finding, Interaction, ReviewSession } from "@hunkyard/domain";
import { Fragment } from "react";
import { useHighlight } from "../code/use-highlight";
import { rowHolds } from "../model/diff-rows";
import { dismissReasonOf, toneOf } from "../model/findings";
import type { FileView, ReviewModel } from "../model/review-model";
import { traceOf } from "../model/trace";
import { CodeLine } from "./CodeLine";
import { FindingNote } from "./FindingNote";
import styles from "./Lens.module.css";

type DiffCodeProps = {
	session: ReviewSession;
	model: ReviewModel;
	file: FileView;
	interaction: Interaction;
	focusedId: string | null;
	showTrace: boolean;
	focus: (findingId: string) => void;
	toggleTrace: () => void;
};

/** The file's change with each finding opened at the line it is about. */
export const DiffCode = ({ session, model, file, interaction, focusedId, showTrace, focus, toggleTrace }: DiffCodeProps) => {
	const tokens = useHighlight(session.snapshot, file.stop.path);
	const placed = new Set<string>();
	const note = (finding: Finding) => (
		<FindingNote
			key={finding.id}
			finding={finding}
			status={model.status(finding)}
			reason={dismissReasonOf(interaction, model.runId, finding)}
			trace={traceOf(session, finding)}
			open={finding.id === focusedId}
			showTrace={showTrace}
			onFocus={() => focus(finding.id)}
			onToggleTrace={toggleTrace}
		/>
	);
	const rows = file.rows.map((row, index) => {
		// A bare separator before the first hunk says nothing.
		if (index === 0 && row.kind === "gap" && !row.text) return null;
		const here = file.findings.filter((finding) => !placed.has(finding.id) && rowHolds(row, finding.side, finding.line));
		for (const finding of here) placed.add(finding.id);
		return (
			<Fragment key={row.id}>
				<CodeLine row={row} tokens={tokens} tone={here[0] ? toneOf[here[0].severity] : null} />
				{here.map(note)}
			</Fragment>
		);
	});
	const elsewhere = file.findings.filter((finding) => !placed.has(finding.id));
	return (
		<>
			{elsewhere.length > 0 && (
				<section className={styles.elsewhere} aria-label="Findings outside the changed lines">
					{elsewhere.map(note)}
				</section>
			)}
			{file.rows.length ? (
				rows
			) : (
				<p className={styles.empty}>{file.stop.status === "D" ? "This file was deleted." : "No text change to show; the file may be binary."}</p>
			)}
		</>
	);
};
