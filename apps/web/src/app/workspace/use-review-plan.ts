import type { ReviewOptions, ReviewPlan } from "@hunkyard/domain";
import { useEffect, useState } from "react";
import { errorMessage } from "../api/client";
import { fetchSavedPlan, planReview } from "../api/endpoints";

const planDelay = 180;
const lastChoiceKey = "hunkyard.reviewers";
const profiles: readonly ReviewOptions["profile"][] = ["quick", "standard", "deep"];

/** The reviewers and verifier picked last time on this browser, laid over the saved defaults. */
const withLastChoice = (saved: ReviewOptions): ReviewOptions => {
	try {
		const last: unknown = JSON.parse(localStorage.getItem(lastChoiceKey) ?? "null");
		if (!last || typeof last !== "object" || saved.workflow) return saved;
		const profile = "profile" in last ? profiles.find((id) => id === last.profile) : undefined;
		const verify = "verify" in last && typeof last.verify === "boolean" ? last.verify : saved.verify;
		return { ...saved, profile: profile ?? saved.profile, verify };
	} catch {
		return saved;
	}
};

const rememberChoice = ({ profile, verify }: ReviewOptions) => {
	try {
		localStorage.setItem(lastChoiceKey, JSON.stringify({ profile, verify }));
	} catch {
		// Storage blocked: the choice lasts for this page only.
	}
};

/** Loads the saved review defaults, then re-plans every edit on the server, which owns the rules. */
export const useReviewPlan = (enabled: boolean) => {
	const [options, setOptions] = useState<ReviewOptions | null>(null);
	const [plan, setPlan] = useState<ReviewPlan | null>(null);
	const [error, setError] = useState("");
	const [checking, setChecking] = useState(true);
	const [attempt, setAttempt] = useState(0);

	// biome-ignore lint/correctness/useExhaustiveDependencies: attempt is the retry trigger, not a value the effect reads.
	useEffect(() => {
		if (!enabled) return;
		let alive = true;
		setError("");
		fetchSavedPlan().then(
			(saved) => alive && setOptions(withLastChoice(saved.options)),
			(cause: unknown) => {
				if (!alive) return;
				setChecking(false);
				setError(errorMessage(cause, "Couldn’t load your review defaults."));
			},
		);
		return () => {
			alive = false;
		};
	}, [enabled, attempt]);

	useEffect(() => {
		if (!options) return;
		let alive = true;
		setChecking(true);
		const timer = window.setTimeout(() => {
			planReview(options).then(
				(next) => {
					if (!alive) return;
					setPlan(next);
					setError("");
					setChecking(false);
				},
				(cause: unknown) => {
					if (!alive) return;
					setPlan(null);
					setChecking(false);
					setError(errorMessage(cause, "This review plan isn’t allowed."));
				},
			);
		}, planDelay);
		return () => {
			alive = false;
			window.clearTimeout(timer);
		};
	}, [options]);

	return {
		options,
		setOptions: (next: ReviewOptions) => {
			rememberChoice(next);
			setOptions(next);
		},
		/** The last plan the server accepted, even while an edit is being checked. */
		draft: plan,
		/** Only a plan that matches the current options and passed the server's checks. */
		ready: plan && !checking && !error ? plan : null,
		checking,
		error,
		retry: () => setAttempt((count) => count + 1),
	};
};
