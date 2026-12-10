import { type AgentId, profileAgents, type ReviewOptions, ReviewOptionsSchema } from "@hunkyard/domain";
import { Segmented, Switch } from "../../system";
import styles from "./ReviewerPicker.module.css";
import { type Profile, profileLabels, reviewerNames } from "./reviewers";

export type ReviewerMode = Profile | "custom";

export const specialistIds: AgentId[] = [
	"correctness",
	"security",
	"frontend",
	"architecture",
	"testing",
	"data",
	"infrastructure",
	"api",
	"concurrency",
	"dependencies",
];

export const modeOf = (options: ReviewOptions | null | undefined): ReviewerMode => (options?.workflow ? "custom" : (options?.profile ?? "standard"));

export const selectedSpecialistsOf = (options: ReviewOptions | null | undefined, planned?: AgentId[]): AgentId[] => {
	const fromWorkflow = options?.workflow?.nodes.map((node) => node.agent).filter((id) => id !== "verifier");
	if (fromWorkflow?.length) return fromWorkflow;
	const fromPlan = planned?.filter((id) => id !== "verifier");
	if (fromPlan?.length) return fromPlan;
	return profileAgents[options?.profile ?? "standard"];
};

export const buildReviewOptions = (base: ReviewOptions | undefined, mode: ReviewerMode, selected: Set<AgentId>, verify: boolean): ReviewOptions => {
	const defaults = base ?? ReviewOptionsSchema.parse({ profile: "standard", verify });
	if (mode !== "custom") {
		const { workflow: _dropped, ...rest } = defaults;
		return { ...rest, profile: mode, verify };
	}
	const specialists = specialistIds.filter((id) => selected.has(id));
	const nodes = [
		...specialists.map((agent) => ({ agent, after: [] as AgentId[] })),
		...(verify ? [{ agent: "verifier" as const, after: specialists }] : []),
	];
	return { ...defaults, profile: defaults.profile, verify, workflow: { version: 1, nodes } };
};

type PickerProps = {
	mode: ReviewerMode;
	setMode: (mode: ReviewerMode) => void;
	selected: Set<AgentId>;
	toggle: (id: AgentId) => void;
	verify: boolean;
	setVerify: (value: boolean) => void;
};

/** Shared reviewer picker: Quick/Standard/Deep profiles or custom specialists, plus verifier toggle. */
export const ReviewerPicker = ({ mode, setMode, selected, toggle, verify, setVerify }: PickerProps) => {
	const emptyCustom = mode === "custom" && selected.size === 0;
	return (
		<div className={styles.root}>
			<div className={styles.section}>
				<Segmented
					label="Reviewers"
					value={mode}
					onChange={setMode}
					options={[
						{ value: "quick", label: profileLabels.quick.name },
						{ value: "standard", label: profileLabels.standard.name },
						{ value: "deep", label: profileLabels.deep.name },
						{ value: "custom", label: "Custom" },
					]}
				/>
				{mode === "custom" ? (
					<fieldset className={styles.list}>
						<legend className="visually-hidden">Specialists</legend>
						{specialistIds.map((id) => (
							<label key={id} className={styles.item}>
								<input type="checkbox" checked={selected.has(id)} onChange={() => toggle(id)} />
								<span className={styles.label}>
									<b>{reviewerNames[id].name}</b>
									<span className={styles.focus}>{reviewerNames[id].focus}</span>
								</span>
							</label>
						))}
					</fieldset>
				) : (
					<p className={styles.hint}>{profileLabels[mode].detail}.</p>
				)}
				{emptyCustom && <p className={styles.hint}>Select at least one specialist to run.</p>}
			</div>
			<Switch
				label="Verify findings"
				description="Re-check every candidate finding against the frozen diff before showing it."
				checked={verify}
				onChange={(event) => setVerify(event.target.checked)}
			/>
		</div>
	);
};
