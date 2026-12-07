import type { Finding, FindingStatus, Interaction, ReviewSession } from "@hunkyard/domain";
import { useCallback, useEffect, useMemo, useState } from "react";
import { applyPatch, approvePatch, draftPatch, patchEffects, proposePatch } from "../api/review-actions";
import { runIdOf } from "./model/findings";
import { applyHunks, type Hunk, hunkCovers, parseHunks } from "./model/patch-hunks";
import type { ReviewState } from "./use-review";

export type FixStep = "draft" | "preview" | "approved" | "applied" | "failed";
export type Patch = Interaction["patches"][number];

const stepOf: Record<Patch["status"], FixStep> = {
	proposed: "preview",
	approved: "approved",
	applying: "failed",
	applied: "applied",
	conflict: "failed",
};

const latestPatch = (interaction: Interaction, runId: string, findingId: string) =>
	interaction.patches.filter((patch) => patch.runId === runId && patch.findingId === findingId).at(-1) ?? null;

/** The frozen text of a changed file: what every patch is previewed and applied against. */
const frozenSource = (session: ReviewSession, path: string) => {
	const change = session.snapshot.changes.find((entry) => entry.newPath === path);
	return session.snapshot.sources.find((entry) => entry.oid === change?.newOid)?.text ?? null;
};

/** Whether a fix can be written for the file: a text file that still exists after the change. */
export const canFix = (session: ReviewSession, path: string) => {
	const change = session.snapshot.changes.find((entry) => entry.newPath === path);
	return Boolean(change && !change.binary && ["100644", "100755"].includes(change.newMode ?? "") && frozenSource(session, path) !== null);
};

type FixArgs = {
	session: ReviewSession;
	interaction: Interaction;
	finding: Finding | null;
	status: (finding: Finding) => FindingStatus;
	actions: Pick<ReviewState, "act" | "decide">;
};

/**
 * Preview, approve, apply: the fix for the finding in focus, one explicit step at a time. Hunks outside the finding are
 * left out by default; leaving one out (or editing the fix) proposes a new patch, so what is approved is exactly what is shown.
 */
export const useFix = ({ session, interaction, finding, status, actions }: FixArgs) => {
	const [openFor, setOpenFor] = useState<string | null>(null);
	const [included, setIncluded] = useState<Set<string>>(new Set());
	const [isolated, setIsolated] = useState(false);
	const [effects, setEffects] = useState<{ key: string; text: string } | null>(null);
	const [working, setWorking] = useState<"drafting" | "saving" | null>(null);
	const runId = runIdOf(session);
	const open = Boolean(finding && openFor === finding.id);
	const patch = finding && open ? latestPatch(interaction, runId, finding.id) : null;
	const hunks = useMemo(() => (patch ? parseHunks(patch.preview) : []), [patch]);
	const outside = useMemo(() => (finding ? hunks.filter((hunk) => !hunkCovers(hunk, finding.line)) : []), [hunks, finding]);
	const patchId = patch?.id ?? null;
	const kept = useCallback((hunk: Hunk) => !outside.includes(hunk) || included.has(`${patchId}:${hunk.id}`), [outside, included, patchId]);
	const step: FixStep = patch ? stepOf[patch.status] : "draft";
	const effectsKey = `${patchId}:${isolated}`;
	const proposed = patch?.status === "proposed";

	useEffect(() => {
		if (!patchId || !proposed) return;
		let current = true;
		patchEffects(session.id, patchId, isolated)
			.then((result) => current && setEffects({ key: `${patchId}:${isolated}`, text: result.description }))
			.catch((cause) => console.warn("Couldn’t describe the patch", cause));
		return () => {
			current = false;
		};
	}, [patchId, proposed, isolated, session.id]);

	const start = useCallback(() => {
		if (!finding || !canFix(session, finding.file)) return;
		setOpenFor(finding.id);
		if (latestPatch(interaction, runId, finding.id)) return;
		setWorking("drafting");
		void actions
			.act(() => draftPatch(session.id, { runId, file: finding.file, findingId: finding.id }), "Couldn’t draft a fix")
			.finally(() => setWorking(null));
	}, [actions, finding, interaction, runId, session]);

	const propose = useCallback(
		async (replacement: string) => {
			if (!finding) return null;
			const saved = await proposePatch(session.id, { runId, file: finding.file, findingId: finding.id, replacement });
			return latestPatch(saved, runId, finding.id);
		},
		[finding, runId, session.id],
	);

	/** Approves the patch as shown: a trimmed one is proposed first, so the approval covers exactly the kept hunks. */
	const approve = useCallback(() => {
		if (patch?.status !== "proposed" || !finding) return;
		const source = frozenSource(session, finding.file);
		const trimmed = outside.some((hunk) => !kept(hunk)) && source !== null;
		setWorking("saving");
		void actions
			.act(async () => {
				const target = trimmed ? await propose(applyHunks(source, hunks, kept)) : patch;
				if (target) await approvePatch(session.id, target.id, isolated);
			}, "Couldn’t approve the fix")
			.finally(() => setWorking(null));
	}, [actions, finding, hunks, isolated, kept, outside, patch, propose, session]);

	const apply = useCallback(() => {
		if (!patch?.approvalToken || !finding) return;
		const token = patch.approvalToken;
		setWorking("saving");
		void actions
			.act(() => applyPatch(session.id, patch.id, token), "Couldn’t apply the fix")
			.then(async (applied) => {
				if (applied) await actions.decide(finding.id, status(finding), "fixed");
			})
			.finally(() => setWorking(null));
	}, [actions, finding, patch, session.id, status]);

	const edit = useCallback(
		(replacement: string) => {
			setWorking("saving");
			return actions.act(() => propose(replacement), "Couldn’t preview your edit").finally(() => setWorking(null));
		},
		[actions, propose],
	);

	const toggleHunk = useCallback(
		(hunk: Hunk) => {
			const key = `${patchId}:${hunk.id}`;
			setIncluded((current) => {
				const next = new Set(current);
				if (!next.delete(key)) next.add(key);
				return next;
			});
		},
		[patchId],
	);

	return {
		open,
		step,
		patch,
		hunks,
		outside,
		kept,
		isolated,
		effects: effects?.key === effectsKey ? effects.text : null,
		working,
		source: finding ? frozenSource(session, finding.file) : null,
		start,
		approve,
		apply,
		edit,
		toggleHunk,
		setIsolated,
		close: () => setOpenFor(null),
	};
};

export type FixState = ReturnType<typeof useFix>;
