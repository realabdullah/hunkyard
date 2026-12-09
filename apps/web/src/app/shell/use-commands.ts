import { useMemo } from "react";
import type { Command } from "../../system";
import { shortcut } from "../keys/keymap";
import { sessionTitle, statusText, timeAgo } from "../workspace/session-text";
import { useWorkspace } from "../workspace/Workspace";
import type { Appearance } from "./appearance";

export const useCommands = ({
	appearance,
	update,
	showKeys,
}: {
	appearance: Appearance;
	update: (patch: Partial<Appearance>) => void;
	showKeys: () => void;
}) => {
	const { sessions, go, disconnect, screenCommands } = useWorkspace();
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
			{
				id: "history",
				label: "Review history",
				group: "Review",
				icon: "clock",
				keywords: ["sessions", "storage", "retention", "delete", "export"],
				onSelect: () => go({ kind: "history" }),
			},
			...screenCommands,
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
				id: "settings-models",
				label: "Models and privacy",
				group: "Settings",
				icon: "settings",
				keywords: ["cloud", "consent", "local", "provider", "key", "token"],
				onSelect: () => go({ kind: "settings", tab: "models" }),
			},
			{
				id: "settings-tuning",
				label: "Review defaults and routing",
				group: "Settings",
				icon: "settings",
				keywords: ["concurrency", "retries", "budget", "cost", "queue", "routing"],
				onSelect: () => go({ kind: "settings", tab: "tuning" }),
			},
			{
				id: "settings-rules",
				label: "Rules and learned rules",
				group: "Settings",
				icon: "shield",
				keywords: ["policy", "instructions", "agents", "learned"],
				onSelect: () => go({ kind: "settings", tab: "rules" }),
			},
			{ id: "disconnect", label: "Disconnect this tab", group: "Settings", icon: "unplug", onSelect: disconnect },
		],
		[list, screenCommands, go, disconnect, appearance.moreContrast, update, showKeys],
	);
};
