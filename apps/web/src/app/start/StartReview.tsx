import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { Button, ErrorState, LoadingState } from "../../system";
import { launchRequest } from "../api/token";
import { shortcut } from "../keys/keymap";
import { useHotkeys } from "../keys/use-hotkeys";
import { useWorkspace } from "../workspace/Workspace";
import { destinationsOf, privacyOf } from "./destinations";
import { RecentReviews } from "./RecentReviews";
import { reviewerCount } from "./reviewers";
import { ScopeFields } from "./ScopeFields";
import styles from "./Start.module.css";
import { StartOptions } from "./StartOptions";
import { StartTokens } from "./StartTokens";
import { initialScope, type ScopeDraft, scopeLabels } from "./scope";
import { type StartMode, useStartReview } from "./use-start-review";

const destinationSentence = { local: "Code stays on this machine.", leaves: "Code leaves this machine.", "needs-consent": "" };

const startLabel = (pending: StartMode | null, draft: ScopeDraft) => {
	if (pending !== "review") return "Start review";
	return draft.kind === "pull-request" ? "Loading pull request…" : "Preparing changes…";
};

const Headline = ({ draft }: { draft: ScopeDraft }) => (
	<h1 id="start-title" className={styles.headline}>
		Review <b>{scopeLabels[draft.kind].phrase}</b>
		{draft.kind === "branch" && draft.baseRef.trim() && <> against {draft.baseRef.trim()}</>}
	</h1>
);

type ActionsProps = {
	draft: ScopeDraft;
	pending: StartMode | null;
	ready: boolean;
	run: (mode: StartMode) => void;
	startButton: RefObject<HTMLButtonElement | null>;
};

const StartActions = ({ draft, pending, ready, run, startButton }: ActionsProps) => (
	<div className={styles.actions}>
		{draft.kind !== "pull-request" && (
			<Button variant="quiet" shortcut={shortcut("readThrough")} loading={pending === "read"} onClick={() => run("read")}>
				{pending === "read" ? "Freezing the changes…" : "Read it myself"}
			</Button>
		)}
		<Button
			ref={startButton}
			variant="primary"
			shortcut={["enter"]}
			loading={pending === "review"}
			disabled={!ready && pending !== "review"}
			onClick={() => run("review")}
		>
			{startLabel(pending, draft)}
		</Button>
	</div>
);

/** One line to start a review: scope, reviewers and destination are all on it, and the defaults make it one keystroke. */
export const StartReview = () => {
	const { health, plan } = useWorkspace();
	const [draft, setDraft] = useState(() => initialScope(launchRequest.pullRequest));
	const [githubConsent, setGithubConsent] = useState(false);
	const { begin, pending, problem, clearProblem } = useStartReview();
	const startButton = useRef<HTMLButtonElement>(null);
	const localOnly = health.state !== "ready" || health.value.target.privacy !== "cloud-allowed";
	const destinations = useMemo(() => (plan.draft ? destinationsOf(plan.draft.agents) : []), [plan.draft]);
	const specialists = plan.draft?.agents.filter((agent) => agent.id !== "verifier").length ?? 0;
	const change = (patch: Partial<ScopeDraft>) => {
		clearProblem();
		setDraft((current) => ({ ...current, ...patch }));
	};
	const run = (mode: StartMode) => void begin(mode, { draft, plan: plan.ready, localOnly, githubConsent });
	useHotkeys({ start: () => run("review"), startPlain: () => run("review"), readThrough: () => run("read") });

	const ready = Boolean(plan.ready);
	useEffect(() => {
		// Arriving with nothing focused, the Start button takes focus so Enter starts the review.
		if (ready && document.activeElement === document.body) startButton.current?.focus();
	}, [ready]);

	if (health.state === "loading") return <LoadingState className={styles.card} title="Connecting to Hunkyard…" />;
	if (health.state === "error")
		return (
			<ErrorState
				className={styles.card}
				title="Can’t reach Hunkyard"
				description={`${health.message} Start it from your project with hunkyard, then try again.`}
			/>
		);

	const privacy = privacyOf(destinations);
	return (
		<section className={styles.card} aria-labelledby="start-title" aria-describedby="start-summary">
			<p className={styles.kicker}>
				{health.value.name ?? "This repository"} · {scopeLabels[draft.kind].detail}
			</p>
			<Headline draft={draft} />
			<p id="start-summary" className={styles.summary}>
				{plan.draft
					? `${reviewerCount(specialists)} ${specialists === 1 ? "reads" : "read"} the change${plan.draft.options.verify ? ", then the verifier re-checks each finding" : ""}. `
					: ""}
				{destinationSentence[privacy]}
			</p>
			<div className={styles.row}>
				<StartTokens
					kind={draft.kind}
					setKind={(kind) => change({ kind })}
					options={plan.options}
					setOptions={plan.setOptions}
					destinations={destinations}
				/>
			</div>
			<StartOptions draft={draft} change={change} />
			<ScopeFields draft={draft} change={change} localOnly={localOnly} githubConsent={githubConsent} setGithubConsent={setGithubConsent} />
			{plan.error && (
				<ErrorState
					title="Check your model settings"
					description={plan.error}
					action={
						<Button size="sm" onClick={plan.retry}>
							Try again
						</Button>
					}
				/>
			)}
			{privacy === "needs-consent" && (
				<p className={styles.refusal} role="alert">
					A reviewer is using a cloud model this repository hasn’t allowed. Allow cloud models in Settings, or switch to a local model.
				</p>
			)}
			{problem && (
				<p className={styles.problem} role="alert">
					{problem}
				</p>
			)}
			<StartActions draft={draft} pending={pending} ready={ready} run={run} startButton={startButton} />
			<p className={styles.hint} aria-live="polite">
				{pending ? "Reading your changes. Large diffs can take a moment." : ""}
			</p>
			<RecentReviews />
		</section>
	);
};
