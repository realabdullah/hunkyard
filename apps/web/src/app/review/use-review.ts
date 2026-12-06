import type { DismissReason, FindingStatus, Interaction, ReviewSession } from "@hunkyard/domain";
import { useCallback, useEffect, useState } from "react";
import { useToast } from "../../system";
import { errorMessage } from "../api/client";
import { fetchInteraction, fetchSession, markFileRead, setFindingStatus } from "../api/endpoints";
import { isLive } from "../workspace/session-text";
import type { Loaded } from "../workspace/Workspace";
import { decisionSteps, runIdOf } from "./model/findings";

const livePollEvery = 2000;

type Review = { session: ReviewSession; interaction: Interaction };

/** One review and its decisions, refreshed while reviewers are still running, with the actions that change them. */
export const useReview = (id: string) => {
	const [review, setReview] = useState<Loaded<Review>>({ state: "loading" });
	const [busy, setBusy] = useState(false);
	const toast = useToast();

	const load = useCallback(async () => {
		try {
			const [session, interaction] = await Promise.all([fetchSession(id), fetchInteraction(id)]);
			setReview({ state: "ready", value: { session, interaction } });
		} catch (cause) {
			// A failed refresh keeps what is on screen; only a first load turns into an error.
			setReview((current) => (current.state === "ready" ? current : { state: "error", message: errorMessage(cause, "Couldn’t load this review.") }));
		}
	}, [id]);

	useEffect(() => {
		void load();
	}, [load]);

	const live = review.state === "ready" && isLive(review.value.session.status);
	useEffect(() => {
		if (!live) return;
		const timer = window.setInterval(() => void load(), livePollEvery);
		return () => window.clearInterval(timer);
	}, [live, load]);

	const act = useCallback(
		async (work: () => Promise<void>, failure: string) => {
			setBusy(true);
			try {
				await work();
				await load();
				return true;
			} catch (cause) {
				toast({ title: failure, description: errorMessage(cause, "Try again in a moment."), tone: "high" });
				return false;
			} finally {
				setBusy(false);
			}
		},
		[load, toast],
	);

	const session = review.state === "ready" ? review.value.session : null;
	const decide = useCallback(
		(findingId: string, from: FindingStatus, to: FindingStatus, reason?: DismissReason) => {
			if (!session) return Promise.resolve(false);
			const runId = runIdOf(session);
			return act(async () => {
				for (const status of decisionSteps(from, to))
					await setFindingStatus(id, findingId, { runId, status, ...(status === "dismissed" && reason ? { reason } : {}) });
			}, "Couldn’t save that decision");
		},
		[act, id, session],
	);
	const markRead = useCallback(
		(path: string, read: boolean) => {
			if (!session) return Promise.resolve(false);
			return act(() => markFileRead(id, session.snapshot.id, path, read), "Couldn’t mark the file read");
		},
		[act, id, session],
	);

	return { review, busy, reload: load, decide, markRead };
};
