import { type ReactNode, useCallback, useMemo, useState } from "react";
import { CommandPalette, IconButton, Kbd } from "../../system";
import { keymap, type ShortcutId, shortcut } from "../keys/keymap";
import { useHotkeys } from "../keys/use-hotkeys";
import { type Destination, destinationsOf } from "../start/destinations";
import { useWorkspace, type Workspace } from "../workspace/Workspace";
import { AppearanceMenu } from "./AppearanceMenu";
import { useAppearance } from "./appearance";
import { BrandMark } from "./BrandMark";
import { KeysDialog } from "./KeysDialog";
import { PointerOverlay } from "./PointerOverlay";
import { PrivacyLine } from "./PrivacyLine";
import styles from "./Shell.module.css";
import { useCommands } from "./use-commands";
import { WorkspaceNav } from "./WorkspaceNav";

const hintsByView: Record<Workspace["view"]["kind"], { id: ShortcutId; text: string }[]> = {
	start: [
		{ id: "start", text: "start" },
		{ id: "palette", text: "commands" },
		{ id: "keys", text: "keys" },
	],
	// The review draws its own hints on the map, beside its zoom controls.
	review: [],
	history: [
		{ id: "newReview", text: "new review" },
		{ id: "palette", text: "commands" },
		{ id: "keys", text: "keys" },
	],
	settings: [
		{ id: "newReview", text: "new review" },
		{ id: "palette", text: "commands" },
		{ id: "keys", text: "keys" },
	],
};

/** On Start the destinations are the planned reviewers'; on a review, the target it ran with. */
const destinationsFor = ({ view, sessions, plan, health }: Workspace): Destination[] => {
	if (view.kind === "review") {
		const session = sessions.state === "ready" ? sessions.value.find((entry) => entry.id === view.id) : undefined;
		return session ? destinationsOf([{ target: session.target }]) : [];
	}
	if (plan.draft) return destinationsOf(plan.draft.agents);
	return health.state === "ready" ? destinationsOf([{ target: health.value.target }]) : [];
};

/** The Atlas frame: a dotted canvas with floating cards for place, privacy and keys around the screen. */
export const Shell = ({ children }: { children: ReactNode }) => {
	const workspace = useWorkspace();
	const { appearance, update } = useAppearance();
	const [palette, setPalette] = useState(false);
	const [keys, setKeys] = useState(false);
	const showKeys = useCallback(() => setKeys(true), []);
	const commands = useCommands({ appearance, update, showKeys });
	const hints = hintsByView[workspace.view.kind];
	const destinations = useMemo(() => destinationsFor(workspace), [workspace]);
	useHotkeys({
		palette: () => setPalette((open) => !open),
		keys: showKeys,
		newReview: () => workspace.go({ kind: "start" }),
	});

	return (
		<div className={styles.frame} data-view={workspace.view.kind}>
			<a className={styles.skip} href="#main">
				Skip to content
			</a>
			<header className={styles.top}>
				<nav className={styles.card} aria-label="Workspace">
					<BrandMark />
					<span className={styles.word}>hunkyard</span>
					<span className={styles.sep} aria-hidden="true" />
					<WorkspaceNav openPalette={() => setPalette(true)} />
				</nav>
				<div className={styles.card}>
					<PrivacyLine destinations={destinations} />
					<span className={styles.sep} aria-hidden="true" />
					<AppearanceMenu appearance={appearance} update={update} />
					<IconButton icon="keyboard" label="Keyboard shortcuts" shortcut={shortcut("keys")} size="sm" tooltipSide="bottom" onClick={showKeys} />
					<IconButton icon="search" label="Commands" shortcut={shortcut("palette")} size="sm" tooltipSide="bottom" onClick={() => setPalette(true)} />
				</div>
			</header>
			{workspace.offline && (
				<p role="status" className={styles.offline}>
					Lost the connection to Hunkyard. Retrying every few seconds; nothing you’ve done is lost.
				</p>
			)}
			<main id="main" tabIndex={-1} className={styles.main}>
				{children}
			</main>
			{hints.length > 0 && (
				<aside className={styles.hints} aria-label="Keyboard hints">
					{hints.map(({ id, text }) => (
						<span key={id} className={styles.hint}>
							<Kbd keys={keymap[id].keys} />
							{text}
						</span>
					))}
				</aside>
			)}
			<CommandPalette open={palette} onClose={() => setPalette(false)} commands={commands} />
			<KeysDialog open={keys} onClose={() => setKeys(false)} />
			<PointerOverlay cursorIcon={appearance.cursorIcon} cursorHints={appearance.cursorHints} />
		</div>
	);
};
