import type { Finding } from "@hunkyard/domain";
import { Fragment, useState } from "react";
import { Button, Icon, Switch } from "../../../system";
import { type Hunk, onlyNewline, type PatchLine } from "../model/patch-hunks";
import type { FixState, FixStep } from "../use-fix";
import styles from "./Fix.module.css";

type FixPanelProps = { fix: FixState; others: Finding[]; model: string };

const trackSteps = ["Preview", "Approve", "Apply"];
const reached: Record<FixStep, number> = { draft: -1, preview: 0, approved: 1, applied: 3, failed: 2 };

const Side = ({ lines, side }: { lines: PatchLine[]; side: "old" | "new" }) => (
	<div className={styles.half}>
		{lines
			.filter((line) => line.kind === "ctx" || line.kind === (side === "old" ? "del" : "add"))
			.map((line) => (
				<code key={line.at} className={styles.row} data-kind={line.kind}>
					{line.text || " "}
				</code>
			))}
	</div>
);

/** Why a hunk is outside the finding: the other finding it touches, and a dropped final newline. */
const outsideWhy = (hunk: Hunk, others: Finding[]) => {
	const touched = others.find((other) => other.line >= hunk.oldStart && other.line < hunk.oldStart + hunk.oldCount);
	const parts = [
		touched ? `touches “${touched.title}”` : null,
		!hunk.endsWithNewline.new && hunk.endsWithNewline.old ? "drops the final newline" : null,
	];
	return parts.filter(Boolean).join(", ");
};

const OutsideBar = ({ hunk, others, kept, toggle }: { hunk: Hunk; others: Finding[]; kept: boolean; toggle: () => void }) => {
	const why = onlyNewline(hunk) ? "only changes the final newline" : outsideWhy(hunk, others);
	return (
		<p className={styles.outside} data-kept={kept || undefined}>
			<Icon name="alert" size={13} />
			<span className={styles.outsideText}>
				{kept ? "Outside this finding" : "1 more hunk outside this finding"}
				{why && ` (${why})`}
			</span>
			<Button size="sm" onClick={toggle}>
				{kept ? "Leave out" : "Include"}
			</Button>
		</p>
	);
};

const Track = ({ step }: { step: FixStep }) => (
	<ol className={styles.track} aria-label="Fix steps">
		{trackSteps.map((name, index) => {
			const done = index < reached[step];
			const now = index === reached[step];
			return (
				<li key={name} data-done={done || undefined} aria-current={now ? "step" : undefined}>
					{done && <Icon name="check" size={11} />}
					{name}
				</li>
			);
		})}
	</ol>
);

const Editor = ({ initial, save, cancel, busy }: { initial: string; save: (text: string) => void; cancel: () => void; busy: boolean }) => {
	const [text, setText] = useState(initial);
	return (
		<div className={styles.editor}>
			<textarea
				className={styles.textarea}
				value={text}
				rows={14}
				spellCheck={false}
				maxLength={50_000}
				aria-label="The whole file after your fix"
				onChange={(event) => setText(event.target.value)}
			/>
			<div className={styles.editorActions}>
				<Button size="sm" variant="primary" loading={busy} disabled={text === initial} onClick={() => save(text)}>
					Preview my edit
				</Button>
				<Button size="sm" variant="quiet" onClick={cancel}>
					Cancel
				</Button>
			</div>
		</div>
	);
};

const Outcome = ({ fix }: { fix: FixState }) => {
	const { patch } = fix;
	if (!patch) return null;
	if (patch.status === "applied")
		return (
			<p className={styles.effects}>
				Written to <code>{patch.destination}</code>, backup <code>{patch.backup}</code>. Rerun to confirm the finding is gone.
			</p>
		);
	if (patch.status === "conflict")
		return <p className={styles.failed}>{patch.error ?? "The file changed since the snapshot, so the fix wasn’t written."}</p>;
	if (patch.status === "applying")
		return (
			<p className={styles.failed}>Applying was interrupted. Check the file and its backup before going on; this approval can’t be used again.</p>
		);
	return <p className={styles.effects}>{fix.effects ?? "Working out what this would change…"}</p>;
};

/** The fix for a finding as a before/after split, hunk by hunk, with the step it has reached and what it will touch on disk. */
export const FixPanel = ({ fix, others, model }: FixPanelProps) => {
	const [editing, setEditing] = useState(false);
	const { patch, step } = fix;
	if (!patch)
		return (
			<div className={styles.panel} role="status">
				<p className={styles.drafting}>
					<span className={styles.dots} aria-hidden="true">
						<i />
						<i />
						<i />
					</span>
					{fix.working === "drafting" ? `${model} is drafting a fix…` : "No fix drafted yet."}
				</p>
			</div>
		);
	return (
		<section className={styles.panel} aria-label="Fix preview">
			<header className={styles.head}>
				<span>Before</span>
				<span>
					After · {patch.replacement === fix.source ? "unchanged" : `drafted by ${model}`}
					{step === "preview" && !editing && (
						<Button size="sm" variant="quiet" className={styles.editButton} onClick={() => setEditing(true)}>
							Edit
						</Button>
					)}
				</span>
			</header>
			{editing ? (
				<Editor
					initial={patch.replacement}
					busy={fix.working === "saving"}
					cancel={() => setEditing(false)}
					save={(text) => void fix.edit(text).then((saved) => saved && setEditing(false))}
				/>
			) : (
				fix.hunks.map((hunk) => {
					const outside = fix.outside.includes(hunk);
					const kept = fix.kept(hunk);
					return (
						<Fragment key={hunk.id}>
							{outside && step === "preview" && <OutsideBar hunk={hunk} others={others} kept={kept} toggle={() => fix.toggleHunk(hunk)} />}
							{kept && (
								<div className={styles.pair}>
									<Side lines={hunk.lines} side="old" />
									<Side lines={hunk.lines} side="new" />
								</div>
							)}
						</Fragment>
					);
				})
			)}
			<footer className={styles.foot}>
				<Track step={step} />
				<Outcome fix={fix} />
				{step === "preview" && (
					<Switch
						checked={fix.isolated}
						onChange={(event) => fix.setIsolated(event.target.checked)}
						label="Try it in a separate worktree"
						description="Leaves your working copy alone."
					/>
				)}
			</footer>
		</section>
	);
};
