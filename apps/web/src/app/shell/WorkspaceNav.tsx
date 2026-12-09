import { Icon, Menu, type MenuEntry } from "../../system";
import { shortcut } from "../keys/keymap";
import { sessionTitle, statusText } from "../workspace/session-text";
import { useWorkspace } from "../workspace/Workspace";
import styles from "./Shell.module.css";

const shownInMenu = 6;
const separator: MenuEntry = "separator";

const placeFor = (view: ReturnType<typeof useWorkspace>["view"], currentTitle: string | null) => {
	if (view.kind === "review") return currentTitle ?? "Review";
	if (view.kind === "history") return "History";
	if (view.kind === "settings") return "Settings";
	return null;
};

/** The repository and where you are in it; the menu moves between Start, History, Settings and recent reviews. */
export const WorkspaceNav = ({ openPalette }: { openPalette: () => void }) => {
	const { health, sessions, view, go } = useWorkspace();
	const name = health.state === "ready" ? (health.value.name ?? "This repository") : "Hunkyard";
	const list = sessions.state === "ready" ? sessions.value : [];
	const current = view.kind === "review" ? list.find((session) => session.id === view.id) : undefined;
	const placeLabel = placeFor(view, current ? sessionTitle(current) : null);
	const entries: MenuEntry[] = [
		{ id: "start", label: "New review", icon: "plus", shortcut: shortcut("newReview"), onSelect: () => go({ kind: "start" }) },
		{ id: "history", label: "History", icon: "clock", onSelect: () => go({ kind: "history" }) },
		{ id: "settings", label: "Settings", icon: "settings", onSelect: () => go({ kind: "settings" }) },
		...(list.length ? [separator] : []),
		...list.slice(0, shownInMenu).map(
			(session): MenuEntry => ({
				id: session.id,
				label: `${sessionTitle(session)} · ${statusText[session.status]}`,
				icon: "clock",
				onSelect: () => go({ kind: "review", id: session.id }),
			}),
		),
		"separator",
		{ id: "palette", label: "All commands", icon: "search", shortcut: shortcut("palette"), onSelect: openPalette },
	];
	return (
		<Menu
			label="Reviews in this repository"
			entries={entries}
			trigger={(props) => (
				<button {...props} type="button" className={styles.nav}>
					<span className={styles.repo}>{name}</span>
					{placeLabel && (
						<>
							<span className={styles.slash} aria-hidden="true">
								/
							</span>
							<span className={styles.place}>{placeLabel}</span>
						</>
					)}
					<Icon name="chevronDown" size={14} className={styles.chevron} />
				</button>
			)}
		/>
	);
};
