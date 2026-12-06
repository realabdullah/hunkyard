import { Field, Icon, Switch } from "../../system";
import styles from "./Start.module.css";
import type { ScopeDraft } from "./scope";

type Props = {
	draft: ScopeDraft;
	change: (patch: Partial<ScopeDraft>) => void;
	localOnly: boolean;
	githubConsent: boolean;
	setGithubConsent: (value: boolean) => void;
};

const RefFields = ({ draft, change }: Pick<Props, "draft" | "change">) => {
	if (draft.kind === "branch")
		return <Field label="Base branch" value={draft.baseRef} spellCheck={false} onChange={(event) => change({ baseRef: event.target.value })} />;
	if (draft.kind !== "commit-range") return null;
	return (
		<div className={styles.pair}>
			<Field label="From" value={draft.from} spellCheck={false} onChange={(event) => change({ from: event.target.value })} />
			<Field label="To" value={draft.to} spellCheck={false} onChange={(event) => change({ to: event.target.value })} />
		</div>
	);
};

const PullRequestFields = ({ draft, change, localOnly, githubConsent, setGithubConsent }: Props) => {
	if (localOnly)
		return (
			<p className={styles.refusal}>
				<Icon name="lock" size={14} />
				GitHub is off while Hunkyard is local only. Allow cloud use in Models and privacy to review a pull request.
			</p>
		);
	return (
		<>
			<Field
				label="Pull request"
				hint="A number from this repository, or a full GitHub link."
				placeholder="#123"
				value={draft.pullRequest}
				spellCheck={false}
				onChange={(event) => change({ pullRequest: event.target.value })}
			/>
			<Switch
				label="Allow GitHub read access for this capture"
				description="Uses your gh login. GitHub sees the repository and pull request number. The pull request’s text and code go only to the reviewers shown here."
				checked={githubConsent}
				onChange={(event) => setGithubConsent(event.target.checked)}
			/>
		</>
	);
};

/** The extra inputs a scope needs, shown only for that scope. */
export const ScopeFields = (props: Props) => {
	const { draft, change } = props;
	const isPullRequest = draft.kind === "pull-request";
	const hasFields = isPullRequest || draft.kind === "branch" || draft.kind === "commit-range" || draft.onlyPaths;
	if (!hasFields) return null;
	return (
		<div className={styles.fields}>
			{isPullRequest ? <PullRequestFields {...props} /> : <RefFields draft={draft} change={change} />}
			{draft.onlyPaths && !isPullRequest && (
				<Field
					label="Only these paths"
					hint="Separate with commas or new lines. Globs like src/**/*.ts work."
					placeholder="src/payments/**, README.md"
					value={draft.paths}
					spellCheck={false}
					onChange={(event) => change({ paths: event.target.value })}
				/>
			)}
		</div>
	);
};
