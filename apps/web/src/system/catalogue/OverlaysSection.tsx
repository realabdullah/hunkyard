import { useState } from "react";
import { Button } from "../components/Button";
import { Dialog, DialogContent } from "../components/Dialog";
import { Field } from "../components/Field";
import { IconButton } from "../components/IconButton";
import { Menu, type MenuEntry, MenuList } from "../components/Menu";
import { Popover, PopoverCard } from "../components/Popover";
import { Switch } from "../components/Switch";
import { ToastCard, useToast } from "../components/Toast";
import { Tooltip } from "../components/Tooltip";
import styles from "./Catalogue.module.css";
import { Cell, Row, Section } from "./Specimen";

const entries: MenuEntry[] = [
	{ id: "open", label: "Open in editor", icon: "arrowRight", shortcut: ["O"], onSelect: () => undefined },
	{ id: "copy", label: "Copy path", icon: "copy", shortcut: ["mod", "C"], onSelect: () => undefined },
	{ id: "rerun", label: "Rerun reviewers", icon: "plus", disabled: true, onSelect: () => undefined },
	"separator",
	{ id: "dismiss", label: "Dismiss finding", icon: "trash", danger: true, shortcut: ["D"], onSelect: () => undefined },
];

const DialogDemo = () => {
	const [open, setOpen] = useState(false);
	return (
		<>
			<Button onClick={() => setOpen(true)}>Open dialog</Button>
			<Dialog
				open={open}
				onClose={() => setOpen(false)}
				title="Apply this patch?"
				description="It changes 2 files in your working tree. Nothing is committed."
				actions={
					<>
						<Button onClick={() => setOpen(false)}>Cancel</Button>
						<Button variant="primary" shortcut={["mod", "enter"]} onClick={() => setOpen(false)}>
							Apply patch
						</Button>
					</>
				}
			>
				<Field label="Note for history" placeholder="Optional" />
			</Dialog>
		</>
	);
};

const ToastDemo = () => {
	const toast = useToast();
	return (
		<>
			<Button
				onClick={() =>
					toast({
						title: "Patch applied",
						description: "2 files changed in your working tree",
						tone: "add",
						action: { label: "Undo", onClick: () => undefined },
					})
				}
			>
				Show toast
			</Button>
			<Button onClick={() => toast({ title: "Model unreachable", description: "Ollama didn't answer on port 11434", tone: "high" })}>
				Show error toast
			</Button>
		</>
	);
};

export const OverlaysSection = () => {
	return (
		<>
			<Section title="Menu" note="Down or Up on the trigger opens it; arrows, Home, End and typeahead move; Esc returns focus.">
				<Row label="live">
					<Menu label="Finding actions" entries={entries} trigger={(props) => <Button {...props}>Actions</Button>} />
					<Menu label="File actions" entries={entries} align="end" trigger={(props) => <IconButton {...props} icon="more" label="File actions" />} />
				</Row>
				<Row label="open">
					<div className={styles.frame}>
						<MenuList label="Finding actions (preview)" entries={entries} />
					</div>
				</Row>
			</Section>

			<Section title="Popover" note="Non-modal; light-dismisses and returns focus to its trigger.">
				<Row label="live">
					<Popover
						label="Privacy"
						title="Where code goes"
						trigger={(props) => (
							<Button {...props} variant="quiet">
								Local only
							</Button>
						)}
					>
						<p>Reviews run on Ollama on this machine. Nothing is sent anywhere else.</p>
						<Switch label="Allow hosted models" />
					</Popover>
				</Row>
				<Row label="open">
					<div className={styles.frame}>
						<PopoverCard title="Where code goes">
							<p>Reviews run on Ollama on this machine. Nothing is sent anywhere else.</p>
						</PopoverCard>
					</div>
				</Row>
			</Section>

			<Section title="Tooltip" note="Shows after a short delay on hover, at once on keyboard focus; Esc hides it.">
				<Row label="states">
					<Cell caption="hover me">
						<Tooltip content="Next finding" shortcut={["J"]}>
							{(trigger) => <Button {...trigger}>Next</Button>}
						</Tooltip>
					</Cell>
					<Cell caption="open">
						<Tooltip content="Rerun this reviewer" shortcut={["R"]} side="right" open>
							{(trigger) => (
								<Button {...trigger} variant="quiet">
									Rerun
								</Button>
							)}
						</Tooltip>
					</Cell>
				</Row>
			</Section>

			<Section title="Dialog" note="Native modal: the page is inert behind it, Esc and the backdrop close it, focus returns to the opener.">
				<Row label="live">
					<DialogDemo />
				</Row>
				<Row label="open">
					<div className={`${styles.frame} ${styles.dialogFrame}`}>
						<DialogContent
							title="Apply this patch?"
							description="It changes 2 files in your working tree. Nothing is committed."
							onClose={() => undefined}
							actions={
								<>
									<Button>Cancel</Button>
									<Button variant="primary">Apply patch</Button>
								</>
							}
						/>
					</div>
				</Row>
			</Section>

			<Section title="Toast" note="Polite by default, assertive for errors; pauses while hovered or focused.">
				<Row label="live">
					<ToastDemo />
				</Row>
				<Row label="tones">
					<ToastCard toast={{ title: "Review saved" }} />
					<ToastCard toast={{ title: "Patch applied", description: "2 files changed", tone: "add" }} />
					<ToastCard toast={{ title: "Stayed on this machine", tone: "private" }} />
					<ToastCard toast={{ title: "Model unreachable", description: "Ollama didn't answer", tone: "high" }} />
				</Row>
			</Section>
		</>
	);
};
