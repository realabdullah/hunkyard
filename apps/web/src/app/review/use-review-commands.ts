import type { ReviewSession } from "@hunkyard/domain";
import { useEffect, useMemo, useRef } from "react";
import type { Command, MenuEntry } from "../../system";
import { shortcut } from "../keys/keymap";
import { useWorkspace } from "../workspace/Workspace";
import { runIdOf } from "./model/findings";
import type { ReviewState } from "./use-review";

type CommandArgs = {
	session: ReviewSession;
	runs: ReviewSession[];
	live: boolean;
	historical: boolean;
	busy: boolean;
	actions: Pick<ReviewState, "rerun" | "cancel" | "chooseRun">;
	discussReview: () => void;
	finish: () => void;
	rerunSame: () => void;
	recapture: () => void;
	exportReview: () => void;
	deleteReview: () => void;
	openPullRequest?: (() => void) | undefined;
};

const startedAt = (run: ReviewSession) => new Date(run.startedAt ?? run.createdAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

type CommandHandlers = Pick<
	CommandArgs,
	"actions" | "discussReview" | "finish" | "rerunSame" | "recapture" | "exportReview" | "deleteReview" | "openPullRequest"
>;

const runHistoryCommands = (runs: ReviewSession[], session: ReviewSession, handlers: { current: CommandHandlers }): Command[] => {
	if (runs.length <= 1) return [];
	return [...runs].reverse().map((run, index) => ({
		id: `run-${runIdOf(run)}`,
		label: `Run ${runs.length - index} · ${startedAt(run)}${index === 0 ? " (latest)" : ""}`,
		detail: `${run.findings.length} finding${run.findings.length === 1 ? "" : "s"}`,
		group: "Runs",
		icon: runIdOf(run) === runIdOf(session) ? "check" : "clock",
		onSelect: () => handlers.current.actions.chooseRun(index === 0 ? null : runIdOf(run)),
	}));
};

const rerunCommands = (idle: boolean, hasPr: boolean, handlers: { current: CommandHandlers }): Command[] => {
	if (!idle) return [];
	const list: Command[] = [
		{
			id: "rerun",
			label: "Review the same code again…",
			detail: "Choose specialists and verifier on the same snapshot",
			group: "Review",
			icon: "undo",
			onSelect: () => handlers.current.rerunSame(),
		},
	];
	if (!hasPr) {
		list.push({
			id: "recapture",
			label: "Capture again and review…",
			detail: "Freezes your latest changes first",
			group: "Review",
			icon: "play",
			onSelect: () => handlers.current.recapture(),
		});
	}
	return list;
};

/**
 * What can be done to the review as a whole, offered twice from one list: in the run menu on the status card and in the
 * command palette. Runs are listed newest first; picking an older one shows it as it was.
 */
export const useReviewCommands = ({
	session,
	runs,
	live,
	historical,
	busy,
	actions,
	discussReview,
	finish,
	rerunSame,
	recapture,
	exportReview,
	deleteReview,
	openPullRequest,
}: CommandArgs) => {
	const { setScreenCommands } = useWorkspace();
	// Handlers change every render; reading them through a ref keeps the list (and the palette it feeds) stable between loads.
	const handlers = useRef<CommandHandlers>({ actions, discussReview, finish, rerunSame, recapture, exportReview, deleteReview, openPullRequest });
	handlers.current = { actions, discussReview, finish, rerunSame, recapture, exportReview, deleteReview, openPullRequest };
	const idle = !live && !busy;
	const hasPr = Boolean(session.snapshot.pullRequest);
	const commands = useMemo<Command[]>(() => {
		const items: Command[] = [
			{ id: "discuss-review", label: "Discuss the whole review", group: "Review", icon: "search", onSelect: () => handlers.current.discussReview() },
		];
		if (hasPr) {
			items.push({
				id: "pull-request",
				label: "Pull request & GitHub publish…",
				group: "Review",
				icon: "external",
				keywords: ["github", "pr", "publish", "refresh"],
				onSelect: () => handlers.current.openPullRequest?.(),
			});
		}
		if (!historical) {
			items.push({
				id: "verdict",
				label: "Hand off to agent…",
				detail: "Copy accepted findings and notes for your coding agent",
				group: "Review",
				icon: "check",
				shortcut: shortcut("verdict"),
				keywords: ["handoff", "handover", "agent", "verdict", "finish", "copy"],
				onSelect: () => handlers.current.finish(),
			});
		}
		if (live && !historical) {
			items.push({ id: "stop", label: "Stop the review", group: "Review", icon: "close", onSelect: () => void handlers.current.actions.cancel() });
		}
		items.push(...rerunCommands(idle, hasPr, handlers));
		items.push({
			id: "export-review",
			label: "Export review JSON…",
			group: "Review",
			icon: "download",
			keywords: ["download", "diagnostic"],
			onSelect: () => handlers.current.exportReview(),
		});
		if (!live) {
			items.push({
				id: "delete-review",
				label: "Delete this review…",
				group: "Review",
				icon: "trash",
				keywords: ["remove"],
				onSelect: () => handlers.current.deleteReview(),
			});
		}
		items.push(...runHistoryCommands(runs, session, handlers));
		return items;
	}, [hasPr, historical, idle, live, runs, session]);

	useEffect(() => {
		setScreenCommands(commands);
		return () => setScreenCommands([]);
	}, [commands, setScreenCommands]);

	return useMemo<MenuEntry[]>(() => {
		const runEntries = commands.filter((command) => command.group === "Runs");
		const reviewEntries = commands.filter((command) => command.group === "Review" && command.id !== "discuss-review");
		const toEntry = ({ id, label, icon, onSelect }: Command): MenuEntry => ({ id, label, icon, onSelect });
		const separator: MenuEntry[] = runEntries.length && reviewEntries.length ? ["separator"] : [];
		return [...reviewEntries.map(toEntry), ...separator, ...runEntries.map(toEntry)];
	}, [commands]);
};
