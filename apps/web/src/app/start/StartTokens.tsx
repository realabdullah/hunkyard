import type { ReviewOptions } from "@hunkyard/domain";
import { Icon, Menu, type MenuEntry, Popover } from "../../system";
import { type Destination, privacyOf } from "./destinations";
import { ReviewPlanSummary } from "./ReviewPlanSummary";
import { type Profile, profileLabels } from "./reviewers";
import styles from "./Start.module.css";
import { type ScopeKind, scopeKinds, scopeLabels } from "./scope";

type Props = {
	kind: ScopeKind;
	setKind: (kind: ScopeKind) => void;
	options: ReviewOptions | null;
	setOptions: (options: ReviewOptions) => void;
	destinations: readonly Destination[];
};

const profiles = Object.keys(profileLabels).filter((id): id is Profile => id in profileLabels);
const separator: MenuEntry = "separator";

const destinationText = (destinations: readonly Destination[]) => {
	const [first] = destinations;
	if (!first) return "checking…";
	return destinations.length > 1 ? `${destinations.length} destinations` : first.host;
};

const reviewersText = (options: ReviewOptions | null) => {
	if (!options) return "…";
	const base = options.workflow ? "saved workflow" : profileLabels[options.profile].name.toLocaleLowerCase();
	return options.verify ? `${base} · verified` : base;
};

const reviewerEntries = (options: ReviewOptions | null, setOptions: (options: ReviewOptions) => void): MenuEntry[] => {
	if (!options) return [];
	const pick = profiles.map(
		(id): MenuEntry => ({
			id,
			label: `${profileLabels[id].name}: ${profileLabels[id].detail.toLocaleLowerCase()}`,
			disabled: Boolean(options.workflow),
			onSelect: () => setOptions({ ...options, profile: id }),
		}),
	);
	const verifier: MenuEntry = {
		id: "verifier",
		label: options.verify ? "Turn the verifier off" : "Turn the verifier on",
		onSelect: () => setOptions({ ...options, verify: !options.verify }),
	};
	return [...pick, separator, verifier];
};

/** Scope, reviewers and destination as one line of choices; each token is its own picker. */
export const StartTokens = ({ kind, setKind, options, setOptions, destinations }: Props) => {
	const scopeEntries = scopeKinds.map((id): MenuEntry => ({ id, label: scopeLabels[id].menu, onSelect: () => setKind(id) }));
	const privacy = privacyOf(destinations);
	return (
		<>
			<Menu
				label="Scope"
				entries={scopeEntries}
				trigger={(props) => (
					<button {...props} type="button" className={styles.token} aria-label={`Scope: ${scopeLabels[kind].menu}`}>
						{scopeLabels[kind].token}
						<Icon name="chevronDown" size={12} />
					</button>
				)}
			/>
			<Menu
				label="Reviewers"
				entries={reviewerEntries(options, setOptions)}
				trigger={(props) => (
					<button {...props} type="button" className={styles.token} disabled={!options} aria-label={`Reviewers: ${reviewersText(options)}`}>
						{reviewersText(options)}
						<Icon name="chevronDown" size={12} />
					</button>
				)}
			/>
			<Popover
				label="Where code goes"
				title="Where this review sends code"
				trigger={(props) => (
					<button
						{...props}
						type="button"
						className={styles.token}
						data-privacy={privacy}
						aria-label={`Code goes to ${destinationText(destinations)}`}
					>
						<span className={styles.tokenDot} aria-hidden="true" />
						{destinationText(destinations)}
					</button>
				)}
			>
				<ReviewPlanSummary destinations={destinations} />
			</Popover>
		</>
	);
};
