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
	recapture: () => void;
};

const startedAt = (run: ReviewSession) => new Date(run.startedAt ?? run.createdAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

/**
 * What can be done to the review as a whole, offered twice from one list: in the run menu on the status card and in the
 * command palette. Runs are listed newest first; picking an older one shows it as it was.
 */
export const useReviewCommands = ({ session, runs, live, historical, busy, actions, discussReview, finish, recapture }: CommandArgs) => {
	const { setScreenCommands } = useWorkspace();
	// Handlers change every render; reading them through a ref keeps the list (and the palette it feeds) stable between loads.
	const handlers = useRef({ actions, discussReview, finish, recapture });
	handlers.current = { actions, discussReview, finish, recapture };
	const idle = !live && !busy;
	const commands = useMemo<Command[]>(() => {
		const runCommands = [...runs].reverse().map(
			(run, index): Command => ({
				id: `run-${runIdOf(run)}`,
				label: `Run ${runs.length - index} · ${startedAt(run)}${index === 0 ? " (latest)" : ""}`,
				detail: `${run.findings.length} finding${run.findings.length === 1 ? "" : "s"}`,
				group: "Runs",
				icon: runIdOf(run) === runIdOf(session) ? "check" : "clock",
				onSelect: () => handlers.current.actions.chooseRun(index === 0 ? null : runIdOf(run)),
			}),
		);
		return [
			{ id: "discuss-review", label: "Discuss the whole review", group: "Review", icon: "search", onSelect: () => handlers.current.discussReview() },
			...(historical
				? []
				: [
						{
							id: "verdict",
							label: "Finish: approve or request changes",
							group: "Review",
							icon: "check",
							shortcut: shortcut("verdict"),
							onSelect: () => handlers.current.finish(),
						} satisfies Command,
					]),
			...(live && !historical
				? [
						{
							id: "stop",
							label: "Stop the review",
							group: "Review",
							icon: "close",
							onSelect: () => void handlers.current.actions.cancel(),
						} satisfies Command,
					]
				: []),
			...(idle
				? [
						{
							id: "rerun",
							label: "Review the same code again",
							detail: "Same snapshot, today’s settings",
							group: "Review",
							icon: "undo",
							onSelect: () => void handlers.current.actions.rerun(null),
						} satisfies Command,
						...(session.snapshot.pullRequest
							? []
							: [
									{
										id: "recapture",
										label: "Capture again and review…",
										detail: "Freezes your latest changes first",
										group: "Review",
										icon: "play",
										onSelect: () => handlers.current.recapture(),
									} satisfies Command,
								]),
					]
				: []),
			...(runs.length > 1 ? runCommands : []),
		];
	}, [historical, idle, live, runs, session]);

	useEffect(() => {
		setScreenCommands(commands);
		return () => setScreenCommands([]);
	}, [commands, setScreenCommands]);

	return useMemo<MenuEntry[]>(() => {
		const runEntries = commands.filter((command) => command.group === "Runs");
		const reviewEntries = commands.filter((command) => command.group === "Review" && command.id !== "discuss-review" && command.id !== "verdict");
		const toEntry = ({ id, label, icon, onSelect }: Command): MenuEntry => ({ id, label, icon, onSelect });
		const separator: MenuEntry[] = runEntries.length && reviewEntries.length ? ["separator"] : [];
		return [...reviewEntries.map(toEntry), ...separator, ...runEntries.map(toEntry)];
	}, [commands]);
};
