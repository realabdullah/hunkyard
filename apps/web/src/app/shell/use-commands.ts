import { useMemo } from "react";
import type { Command } from "../../system";
import { shortcut } from "../keys/keymap";
import { sessionTitle, statusText, timeAgo } from "../workspace/session-text";
import { useWorkspace } from "../workspace/Workspace";
import type { Appearance } from "./appearance";

/** Until C6 brings Settings over, models and privacy are edited in the current UI. */
const openCurrentSettings = () => window.location.assign("/");

export const useCommands = ({
	appearance,
	update,
	showKeys,
}: {
	appearance: Appearance;
	update: (patch: Partial<Appearance>) => void;
	showKeys: () => void;
}) => {
	const { sessions, go, disconnect } = useWorkspace();
	const list = sessions.state === "ready" ? sessions.value : [];
	return useMemo<Command[]>(
		() => [
			{
				id: "start",
				label: "Start a new review",
				group: "Review",
				icon: "plus",
				shortcut: shortcut("newReview"),
				onSelect: () => go({ kind: "start" }),
			},
			...list.map(
				(session): Command => ({
					id: `session-${session.id}`,
					label: sessionTitle(session),
					detail: `${statusText[session.status]} · ${timeAgo(session.createdAt)}`,
					group: "Recent reviews",
					icon: "clock",
					keywords: session.snapshot.files,
					onSelect: () => go({ kind: "review", id: session.id }),
				}),
			),
			{ id: "theme-system", label: "Match the system theme", group: "Appearance", icon: "contrast", onSelect: () => update({ theme: "system" }) },
			{ id: "theme-light", label: "Light theme", group: "Appearance", icon: "contrast", onSelect: () => update({ theme: "light" }) },
			{ id: "theme-dark", label: "Dark theme", group: "Appearance", icon: "contrast", onSelect: () => update({ theme: "dark" }) },
			{
				id: "contrast",
				label: appearance.moreContrast ? "Turn off increased contrast" : "Turn on increased contrast",
				group: "Appearance",
				icon: "contrast",
				onSelect: () => update({ moreContrast: !appearance.moreContrast }),
			},
			{ id: "keys", label: "Keyboard shortcuts", group: "Help", icon: "keyboard", shortcut: shortcut("keys"), onSelect: showKeys },
			{
				id: "settings",
				label: "Models and privacy",
				detail: "Opens in the current UI",
				group: "Settings",
				icon: "settings",
				keywords: ["cloud", "consent", "local"],
				onSelect: openCurrentSettings,
			},
			{ id: "disconnect", label: "Disconnect this tab", group: "Settings", icon: "unplug", onSelect: disconnect },
		],
		[list, go, disconnect, appearance.moreContrast, update, showKeys],
	);
};
