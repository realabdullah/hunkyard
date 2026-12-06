import { Icon } from "../../../system";
import { reviewerNames } from "../../start/reviewers";
import type { Trace as TraceData } from "../model/trace";
import styles from "./Lens.module.css";

const verifierText: Record<TraceData["verifier"], string | null> = {
	kept: "re-read the change and kept it",
	unchecked: "hasn’t checked it",
	none: null,
};

/** The verification trace: each reviewer's call, the verifier's, then what was read and what stayed unseen. */
export const Trace = ({ trace, line }: { trace: TraceData; line: number }) => {
	const verifier = verifierText[trace.verifier];
	return (
		<div className={styles.trace}>
			<ol className={styles.steps} aria-label="Who checked it">
				{trace.steps.map((step) => (
					<li key={step.agent} data-off={!step.flagged || undefined}>
						<i aria-hidden="true" />
						<b>{reviewerNames[step.agent].name}</b>
						<span>{step.flagged ? `flagged line ${line}` : "didn’t flag it"}</span>
					</li>
				))}
				{verifier && (
					<li data-off={trace.verifier !== "kept" || undefined}>
						<i aria-hidden="true" />
						<b>Verifier</b>
						<span>{verifier}</span>
					</li>
				)}
			</ol>
			<div className={styles.traceColumns}>
				<section>
					<h4>Read</h4>
					<ul>
						{trace.read.map((entry) => (
							<li key={`${entry.path}:${entry.what}`}>
								<code>{entry.path}</code> <small>{entry.what}</small>
							</li>
						))}
						{trace.otherChanged > 0 && (
							<li>
								<small>
									and {trace.otherChanged} other changed file{trace.otherChanged === 1 ? "" : "s"}
								</small>
							</li>
						)}
					</ul>
				</section>
				<section>
					<h4>Didn’t see</h4>
					{trace.unseen.length ? (
						<ul>
							{trace.unseen.map((entry) => (
								<li key={`${entry.path}:${entry.why}`} className={styles.unseen}>
									<Icon name={entry.kind === "hidden" ? "lock" : "eyeOff"} size={12} />
									<code>{entry.path}</code> <small>{entry.why}</small>
								</li>
							))}
						</ul>
					) : (
						<p className={styles.none}>Nothing was held back.</p>
					)}
				</section>
			</div>
		</div>
	);
};
