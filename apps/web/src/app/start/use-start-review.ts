import { parsePullRequest, type ReviewPlan } from "@hunkyard/domain";
import { useState } from "react";
import { errorMessage } from "../api/client";
import { fetchGithubRepository, startPullRequestReview, startReadThrough, startReview } from "../api/endpoints";
import { useWorkspace } from "../workspace/Workspace";
import { destinationsOf, privacyOf } from "./destinations";
import { captureRequest, type ScopeDraft } from "./scope";

export type StartMode = "review" | "read";

type Inputs = { draft: ScopeDraft; plan: ReviewPlan | null; localOnly: boolean; githubConsent: boolean };

const pullRequestOf = async (link: string) => {
	const { repository } = await fetchGithubRepository();
	try {
		return parsePullRequest(link, repository);
	} catch {
		throw new Error("That isn’t a pull request number or a GitHub pull request link.");
	}
};

/** The checks the server would refuse anyway, said before anything is captured. An empty string refuses quietly when the form already says why. */
const refusalFor = (mode: StartMode, { draft, plan, localOnly, githubConsent }: Inputs) => {
	if (mode === "review" && !plan) return "The review plan is still being checked.";
	if (mode === "review" && plan && privacyOf(destinationsOf(plan.agents)) === "needs-consent")
		return "A reviewer is set to a cloud model this repository hasn’t allowed. Allow cloud use in Models and privacy, or route it to a local model.";
	if (draft.kind !== "pull-request") return null;
	if (mode === "read") return "Reading it yourself works on a local scope, not a pull request.";
	if (localOnly) return "";
	if (!draft.pullRequest.trim()) return "Enter a pull request number or link.";
	return githubConsent ? null : "Allow GitHub read access for this capture first.";
};

const create = async (mode: StartMode, { draft, plan }: Inputs) => {
	if (draft.kind === "pull-request" && plan) return startPullRequestReview(await pullRequestOf(draft.pullRequest.trim()), plan.options);
	const capture = captureRequest(draft);
	if (!capture.ok) throw new Error(capture.problems.join(" "));
	if (mode === "read") return startReadThrough(capture.scope);
	if (!plan) throw new Error("The review plan is still being checked.");
	return startReview(capture.scope, plan.options);
};

/** Captures the scope and opens the new review; one start at a time, with the reason when it can't. */
export const useStartReview = () => {
	const { go, reload } = useWorkspace();
	const [pending, setPending] = useState<StartMode | null>(null);
	const [problem, setProblem] = useState("");

	const begin = async (mode: StartMode, inputs: Inputs) => {
		if (pending) return;
		const refusal = refusalFor(mode, inputs);
		if (refusal !== null) return setProblem(refusal);
		setProblem("");
		setPending(mode);
		try {
			const session = await create(mode, inputs);
			go({ kind: "review", id: session.id });
			void reload();
		} catch (cause) {
			setProblem(errorMessage(cause, "Couldn’t start the review."));
		} finally {
			setPending(null);
		}
	};

	return { begin, pending, problem, clearProblem: () => setProblem("") };
};
