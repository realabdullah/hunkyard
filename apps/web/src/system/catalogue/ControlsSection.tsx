import { useState } from "react";
import { Badge } from "../components/Badge";
import { Button } from "../components/Button";
import { Combobox } from "../components/Combobox";
import { Field } from "../components/Field";
import { Icon } from "../components/Icon";
import { IconButton } from "../components/IconButton";
import { Kbd } from "../components/Kbd";
import { Segmented } from "../components/Segmented";
import { Switch } from "../components/Switch";
import { Tabs } from "../components/Tabs";
import { Cell, type PreviewState, Row, Section, States } from "./Specimen";

const buttonVariants: Array<"primary" | "secondary" | "quiet" | "danger"> = ["primary", "secondary", "quiet", "danger"];
const buttonStates: PreviewState[] = ["default", "hover", "focus", "active", "disabled", "loading"];
const fieldStates: PreviewState[] = ["default", "hover", "focus", "disabled", "error"];
const iconButtonVariants: Array<"quiet" | "secondary"> = ["quiet", "secondary"];
const models = [
	{ value: "local", label: "Qwen 2.5 Coder 14B", detail: "Ollama · local" },
	{ value: "studio", label: "Devstral Small", detail: "LM Studio · local" },
	{ value: "hosted", label: "Claude Sonnet 5.5", detail: "hosted" },
	{ value: "offline", label: "llama.cpp server", detail: "not running", disabled: true },
];

export const ControlsSection = () => {
	const [model, setModel] = useState<string | undefined>("local");
	const [scope, setScope] = useState("staged");
	const [localOnly, setLocalOnly] = useState(true);
	return (
		<>
			<Section title="Button" note="Primary is ink; danger is the only hued button and is kept for destructive acts.">
				{buttonVariants.map((variant) => (
					<Row key={variant} label={variant}>
						<States
							states={buttonStates}
							render={(props, state) => (
								<Button {...props} variant={variant} loading={state === "loading"} shortcut={variant === "primary" ? ["mod", "enter"] : undefined}>
									{variant === "danger" ? "Discard patch" : "Start review"}
								</Button>
							)}
						/>
					</Row>
				))}
				<Row label="small, icon">
					<Cell caption="sm">
						<Button size="sm" icon={<Icon name="plus" />}>
							New review
						</Button>
					</Cell>
					<Cell caption="sm quiet">
						<Button size="sm" variant="quiet" icon={<Icon name="copy" />}>
							Copy path
						</Button>
					</Cell>
				</Row>
			</Section>

			<Section title="IconButton" note="Always labelled; the label shows as a tooltip with its shortcut.">
				{iconButtonVariants.map((variant) => (
					<Row key={variant} label={variant}>
						<States
							states={["default", "hover", "focus", "active", "disabled"]}
							render={(props) => <IconButton {...props} variant={variant} icon="more" label="More actions" shortcut={["mod", "."]} />}
						/>
					</Row>
				))}
			</Section>

			<Section title="Field">
				<Row label="text">
					<States
						states={fieldStates}
						render={(props, state) => (
							<Field
								{...props}
								label="Branch"
								placeholder="main"
								defaultValue={state === "error" ? "fix/" : undefined}
								hint={state === "error" ? undefined : "Compared against your working tree"}
								error={state === "error" ? "Branch name can't end with a slash" : undefined}
							/>
						)}
					/>
				</Row>
				<Row label="with icon">
					<Cell caption="search">
						<Field label="Search files" hideLabel placeholder="Search files" icon={<Icon name="search" />} suffix={<Kbd keys={["mod", "P"]} />} />
					</Cell>
				</Row>
			</Section>

			<Section title="Combobox" note="Type to filter; arrows move, Enter picks, Esc closes then clears.">
				<Row label="states">
					<Cell caption="default">
						<Combobox label="Model" options={models} value={model} onChange={setModel} hint="Runs on this machine" />
					</Cell>
					<Cell caption="loading">
						<Combobox label="Model" options={[]} value={undefined} onChange={setModel} loading placeholder="Finding models…" />
					</Cell>
					<Cell caption="disabled">
						<Combobox label="Model" options={models} value="local" onChange={setModel} disabled />
					</Cell>
					<Cell caption="error">
						<Combobox
							label="Model"
							options={models}
							value={undefined}
							onChange={setModel}
							error="Pick a model to review with"
							placeholder="Choose a model"
						/>
					</Cell>
				</Row>
			</Section>

			<Section title="Switch">
				<Row label="states">
					<Cell caption="interactive">
						<Switch
							label="Local only"
							description="Code never leaves this machine"
							checked={localOnly}
							onChange={(event) => setLocalOnly(event.target.checked)}
						/>
					</Cell>
					<States states={["hover", "focus", "disabled"]} render={(props) => <Switch {...props} label="Verify findings" defaultChecked={false} />} />
					<Cell caption="disabled on">
						<Switch label="Verify findings" checked disabled readOnly />
					</Cell>
				</Row>
			</Section>

			<Section title="Segmented" note="A radio group: arrows move and select.">
				<Row label="states">
					<Cell caption="md">
						<Segmented
							label="Scope"
							value={scope}
							onChange={setScope}
							options={[
								{ value: "staged", label: "Staged" },
								{ value: "branch", label: "Branch" },
								{ value: "commit", label: "Commit" },
								{ value: "pr", label: "Pull request", disabled: true },
							]}
						/>
					</Cell>
					<Cell caption="sm">
						<Segmented
							label="Diff"
							size="sm"
							value="unified"
							onChange={() => undefined}
							options={[
								{ value: "unified", label: "Unified" },
								{ value: "split", label: "Split" },
							]}
						/>
					</Cell>
				</Row>
			</Section>

			<Section title="Tabs" note="Arrows move and activate; the panel is one Tab stop.">
				<Tabs
					label="Finding"
					items={[
						{ id: "why", label: "Why", panel: <p>The handler reads the token before the session check, so a stale tab can replay it.</p> },
						{ id: "evidence", label: "Evidence", count: 3, panel: <p>Three call sites read the same token.</p> },
						{ id: "trace", label: "Trace", panel: <p>5 of 5 reviewers · verifier kept it</p> },
						{ id: "patch", label: "Patch", disabled: true, panel: null },
					]}
				/>
			</Section>

			<Section title="Kbd and Badge">
				<Row label="kbd">
					<Cell caption="combo">
						<Kbd keys={["mod", "K"]} />
					</Cell>
					<Cell caption="single">
						<Kbd keys={["J"]} />
					</Cell>
					<Cell caption="named">
						<Kbd keys={["shift", "enter"]} />
					</Cell>
				</Row>
				<Row label="badge">
					<Badge>12 files</Badge>
					<Badge tone="high">High</Badge>
					<Badge tone="medium">Medium</Badge>
					<Badge tone="low">Low</Badge>
					<Badge tone="add">+128</Badge>
					<Badge tone="del">−42</Badge>
					<Badge tone="private" dot={false}>
						<Icon name="lock" size={12} />
						Local only
					</Badge>
				</Row>
			</Section>
		</>
	);
};
