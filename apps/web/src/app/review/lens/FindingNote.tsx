import type { DismissReason, Finding, FindingStatus, Interaction } from "@hunkyard/domain";
import { type ReactNode, useEffect, useRef } from "react";
import { Button, Icon } from "../../../system";
import { shortcut } from "../../keys/keymap";
import { dismissReasons, isSettled, severityWord, toneOf } from "../model/findings";
import type { Trace as TraceData } from "../model/trace";
import styles from "./Lens.module.css";
import { Trace } from "./Trace";

type NoteProps = {
	finding: Finding;
	status: FindingStatus;
	reason: DismissReason | undefined;
	trace: TraceData;
	/** How this finding relates to the run before it, after a rerun. */
	comparison: Outcome | null;
	open: boolean;
	showTrace: boolean;
	onFocus: () => void;
	onToggleTrace: () => void;
	children?: ReactNode;
};

type Outcome = Interaction["comparisons"][number]["outcome"];

const comparisonWord: Record<Outcome, string | null> = {
	matched: "seen last run",
	reintroduced: "back again",
	uncertain: "maybe seen last run",
	stale: null,
};

const circumference = 2 * Math.PI * 6.5;

/** A ring filled by how many reviewers flagged the finding. */
const AgreementRing = ({ share }: { share: number }) => (
	<svg className={styles.ring} viewBox="0 0 18 18" aria-hidden="true">
		<circle cx="9" cy="9" r="6.5" className={styles.ringTrack} />
		<circle cx="9" cy="9" r="6.5" className={styles.ringFill} strokeDasharray={`${share * circumference} ${circumference}`} />
	</svg>
);

const statusWord: Partial<Record<FindingStatus, string>> = { accepted: "accepted", fixed: "fixed", stale: "out of date", dismissed: "dismissed" };

const metaOf = (finding: Finding, status: FindingStatus, reason: DismissReason | undefined) => {
	if (status === "dismissed" && reason) return `dismissed · ${dismissReasons.find((entry) => entry.id === reason)?.label.toLowerCase() ?? reason}`;
	const settled = statusWord[status];
	if (settled) return settled;
	return finding.verified ? `${severityWord[finding.severity]} · verified` : severityWord[finding.severity];
};

/** A finding at its line: a quiet one-line head, opening into the what, why and how it was checked. */
export const FindingNote = ({ finding, status, reason, trace, comparison, open, showTrace, onFocus, onToggleTrace, children }: NoteProps) => {
	const ref = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (open) ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
	}, [open]);
	const unseen = trace.unseen.length;
	const verifier = { kept: "verifier kept it", unchecked: "not verified", none: null }[trace.verifier];
	const history = comparison ? comparisonWord[comparison] : null;
	return (
		<div
			ref={ref}
			className={styles.note}
			data-tone={toneOf[finding.severity]}
			data-open={open || undefined}
			data-done={isSettled(status) || undefined}
		>
			<button type="button" className={styles.noteHead} aria-expanded={open} onClick={onFocus}>
				<AgreementRing share={trace.flaggedBy / trace.reviewers} />
				<span className={styles.noteTitle}>{finding.title}</span>
				<span className={styles.noteMeta}>
					{history && <span data-again={comparison === "reintroduced" || undefined}>{history} · </span>}
					{metaOf(finding, status, reason)}
				</span>
			</button>
			{open && (
				<div className={styles.noteBody}>
					<p className={styles.by}>
						<span className={styles.modelTag}>Model</span>
						{finding.model}
						{finding.confidence && `, ${finding.confidence} confidence`}
					</p>
					<p>{finding.explanation}</p>
					<p className={styles.recommendation}>{finding.recommendation}</p>
					<div className={styles.verify}>
						<span>
							{trace.flaggedBy} of {trace.reviewers} reviewer{trace.reviewers === 1 ? "" : "s"}
						</span>
						{verifier && <span>{verifier}</span>}
						{unseen > 0 && (
							<span className={styles.private}>
								<Icon name="eyeOff" size={12} />
								{unseen} thing{unseen === 1 ? "" : "s"} unseen
							</span>
						)}
						<Button size="sm" className={styles.traceToggle} shortcut={shortcut("trace")} aria-expanded={showTrace} onClick={onToggleTrace}>
							{showTrace ? "Hide trace" : "Show trace"}
						</Button>
					</div>
					{showTrace && <Trace trace={trace} line={finding.line} />}
					{children}
				</div>
			)}
		</div>
	);
};
