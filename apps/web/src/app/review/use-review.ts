import type { DismissReason, FindingStatus, Interaction, ReviewSession } from "@hunkyard/domain";
import { useCallback, useEffect, useRef, useState } from "react";
import { useToast } from "../../system";
import { errorMessage } from "../api/client";
import { fetchInteraction, fetchSession, setFindingStatus, updateReadThrough } from "../api/endpoints";
import { cancelReview, fetchRuns, rerunReview } from "../api/review-actions";
import type { Loaded } from "../workspace/Workspace";
import { decisionSteps, runIdOf } from "./model/findings";
import { useRunEvents } from "./use-run-events";

type Review = { latest: ReviewSession; runs: ReviewSession[]; interaction: Interaction };
type ReadThroughChange = Parameters<typeof updateReadThrough>[1];

/** Runs the latest load, and once more if another was asked for while it was in flight, so bursts of events cost two loads. */
const useCoalesced = (load: () => Promise<void>) => {
	const flight = useRef<Promise<void> | null>(null);
	const again = useRef(false);
	return useCallback(() => {
		if (flight.current) {
			again.current = true;
			return flight.current;
		}
		const run = async () => {
			do {
				again.current = false;
				await load();
			} while (again.current);
			flight.current = null;
		};
		flight.current = run();
		return flight.current;
	}, [load]);
};

/** One review, its runs and decisions, kept current by the review's event stream, with the actions that change them. */
export const useReview = (id: string) => {
	const [review, setReview] = useState<Loaded<Review>>({ state: "loading" });
	const [chosenRun, setChosenRun] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const runsKey = useRef("");
	const toast = useToast();

	const load = useCallback(async () => {
		try {
			const [latest, interaction] = await Promise.all([fetchSession(id), fetchInteraction(id)]);
			// Earlier runs never change, so the list is fetched again only when a run starts or settles.
			const key = `${runIdOf(latest)}:${latest.status}`;
			const runs = key === runsKey.current ? null : await fetchRuns(id);
			runsKey.current = key;
			setReview((current) => {
				const kept = current.state === "ready" ? current.value.runs : [];
				return { state: "ready", value: { latest, interaction, runs: runs ?? kept } };
			});
		} catch (cause) {
			// A failed refresh keeps what is on screen; only a first load turns into an error.
			setReview((current) => (current.state === "ready" ? current : { state: "error", message: errorMessage(cause, "Couldn’t load this review.") }));
		}
	}, [id]);
	const reload = useCoalesced(load);
	const { events } = useRunEvents(id, () => void reload());

	useEffect(() => {
		void reload();
	}, [reload]);

	const act = useCallback(
		async (work: () => Promise<unknown>, failure: string) => {
			setBusy(true);
			try {
				await work();
				await reload();
				return true;
			} catch (cause) {
				console.warn(failure, cause);
				toast({ title: failure, description: errorMessage(cause, "Try again in a moment."), tone: "high" });
				await reload();
				return false;
			} finally {
				setBusy(false);
			}
		},
		[reload, toast],
	);

	const latest = review.state === "ready" ? review.value.latest : null;
	const session = (review.state === "ready" && review.value.runs.find((run) => runIdOf(run) === chosenRun)) || latest;
	const historical = Boolean(session && latest && runIdOf(session) !== runIdOf(latest));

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
	const readThrough = useCallback(
		(change: ReadThroughChange, failure = "Couldn’t save that") => act(() => updateReadThrough(id, change), failure),
		[act, id],
	);
	const rerun = useCallback(
		(recapture: { paths?: string[] } | null) => {
			if (!latest) return Promise.resolve(false);
			setChosenRun(null);
			return act(() => rerunReview(id, latest.revision, recapture), "Couldn’t start the rerun");
		},
		[act, id, latest],
	);
	const cancel = useCallback(() => act(() => cancelReview(id), "Couldn’t stop the review"), [act, id]);

	const value = review.state === "ready" && session ? { ...review.value, session, historical } : null;
	return { review, value, events, busy, act, reload, chooseRun: setChosenRun, decide, readThrough, rerun, cancel };
};

export type ReviewState = ReturnType<typeof useReview>;
