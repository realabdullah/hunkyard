import type { AgentId, ReviewOptions } from "@hunkyard/domain";
import { useState } from "react";
import { Icon, Menu, type MenuEntry, Popover } from "../../system";
import { type Destination, privacyOf } from "./destinations";
import { buildReviewOptions, modeOf, type ReviewerMode, ReviewerPicker, selectedSpecialistsOf } from "./ReviewerPicker";
import { ReviewPlanSummary } from "./ReviewPlanSummary";
import { profileLabels } from "./reviewers";
import styles from "./Start.module.css";
import { type ScopeKind, scopeKinds, scopeLabels } from "./scope";

type Props = {
	kind: ScopeKind;
	setKind: (kind: ScopeKind) => void;
	options: ReviewOptions | null;
	setOptions: (options: ReviewOptions) => void;
	destinations: readonly Destination[];
};

const destinationText = (destinations: readonly Destination[]) => {
	const [first] = destinations;
	if (!first) return "checking…";
	return destinations.length > 1 ? `${destinations.length} destinations` : first.host;
};

const reviewersText = (options: ReviewOptions | null) => {
	if (!options) return "…";
	const customCount = options.workflow?.nodes.filter((node) => node.agent !== "verifier").length;
	const base = customCount ? `custom (${customCount})` : profileLabels[options.profile].name.toLocaleLowerCase();
	return options.verify ? `${base} · verified` : base;
};

const StartReviewerPopover = ({ options, setOptions }: { options: ReviewOptions | null; setOptions: (options: ReviewOptions) => void }) => {
	const [custom, setCustom] = useState<Set<AgentId>>(() => new Set(selectedSpecialistsOf(options)));
	const mode = modeOf(options);
	const verify = options?.verify ?? true;

	const changeMode = (next: ReviewerMode) => {
		if (!options) return;
		const active = custom.size ? custom : new Set(selectedSpecialistsOf(options));
		if (next === "custom") setCustom(active);
		setOptions(buildReviewOptions(options, next, active, verify));
	};

	const toggleSpecialist = (id: AgentId) => {
		if (!options) return;
		const next = new Set(custom);
		if (next.has(id)) next.delete(id);
		else next.add(id);
		setCustom(next);
		if (next.size > 0) setOptions(buildReviewOptions(options, "custom", next, verify));
	};

	const changeVerify = (nextVerify: boolean) => {
		if (!options) return;
		setOptions(buildReviewOptions(options, mode, custom, nextVerify));
	};

	return (
		<Popover
			label="Reviewers"
			title="Choose reviewers"
			trigger={(props) => (
				<button {...props} type="button" className={styles.token} disabled={!options} aria-label={`Reviewers: ${reviewersText(options)}`}>
					{reviewersText(options)}
					<Icon name="chevronDown" size={12} />
				</button>
			)}
		>
			<ReviewerPicker mode={mode} setMode={changeMode} selected={custom} toggle={toggleSpecialist} verify={verify} setVerify={changeVerify} />
		</Popover>
	);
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
			<StartReviewerPopover options={options} setOptions={setOptions} />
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
