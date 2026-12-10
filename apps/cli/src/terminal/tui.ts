import { spawn } from "node:child_process";
import { emitKeypressEvents, type Key } from "node:readline";
import { buildHandoff, effectiveStatus } from "@hunkyard/core";
import type { DismissReason, Finding, FindingStatus, Interaction, ReviewSession } from "@hunkyard/domain";
import { type Ansi, createAnsi, shouldUseColor, terminalControl } from "./ansi";
import { dismissReasonChoices, latestTransitionOf, orderFindings, renderInlineReview } from "./inline";
import { formatTriageSummary, renderTuiScreen, type TuiMode, type TuiOutputStream } from "./tui-render";

export { formatTriageSummary, type TuiOutputStream };

export type TuiService = {
	interaction: {
		transition: (
			id: string,
			findingId: string,
			input: { revision: number; runId: string; status: FindingStatus; reason?: DismissReason; note?: string },
		) => Promise<Interaction>;
	};
};

export type TuiInputStream = NodeJS.ReadableStream & {
	isTTY?: boolean;
	isRaw?: boolean;
	setRawMode?: (mode: boolean) => void;
	resume?: () => void;
	pause?: () => void;
};

export type TuiResult = {
	action: "quit" | "open" | "handoff-print";
	interactive: boolean;
	session: ReviewSession;
	interaction: Interaction;
	handoffPrompt?: string | undefined;
	interrupted?: boolean | undefined;
};

type UndoEntry = { findingId: string; from: FindingStatus; fromReason?: DismissReason | undefined };

const settledStatuses = new Set<FindingStatus>(["accepted", "fixed", "dismissed", "stale"]);

const pipeToCommand = (command: string, args: string[], text: string): Promise<boolean> =>
	new Promise((resolve) => {
		let settled = false;
		const finish = (ok: boolean) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolve(ok);
		};
		const child = spawn(command, args, { stdio: ["pipe", "ignore", "ignore"] });
		const timer = setTimeout(() => {
			child.kill();
			finish(false);
		}, 1500);
		timer.unref();
		child.once("error", () => finish(false));
		child.once("close", (code) => finish(code === 0));
		child.stdin.once("error", () => finish(false));
		child.stdin.end(text);
	});

const clipboardCandidates = (): [string, string[]][] => {
	if (process.platform === "darwin") return [["pbcopy", []]];
	if (process.platform === "win32") return [["clip", []]];
	if (process.env.WAYLAND_DISPLAY) return [["wl-copy", []]];
	return [
		["xclip", ["-selection", "clipboard"]],
		["xsel", ["--clipboard", "--input"]],
	];
};

const defaultClipboardCopy = async (text: string): Promise<boolean> => {
	for (const [command, args] of clipboardCandidates()) {
		if (await pipeToCommand(command, args, text)) return true;
	}
	return false;
};

const decisionSteps = (from: FindingStatus, to: FindingStatus, replaceDismissReason = false): FindingStatus[] => {
	if (from === to && !replaceDismissReason) return [];
	return settledStatuses.has(from) && to !== "open" ? ["open", to] : [to];
};

const nextUndecidedIndex = (findings: Finding[], interaction: Interaction, runId: string, fromIndex: number): number => {
	if (!findings.length) return 0;
	for (let offset = 1; offset <= findings.length; offset += 1) {
		const index = (fromIndex + offset) % findings.length;
		const finding = findings[index];
		if (finding && !settledStatuses.has(effectiveStatus(interaction, runId, finding))) return index;
	}
	return fromIndex;
};

const applyDecision = async ({
	session,
	interaction,
	service,
	findingId,
	to,
	reason,
}: {
	session: ReviewSession;
	interaction: Interaction;
	service: TuiService;
	findingId: string;
	to: FindingStatus;
	reason?: DismissReason | undefined;
}) => {
	const finding = session.findings.find((entry) => entry.id === findingId);
	if (!finding) return { interaction, changed: false, from: "open" as FindingStatus };
	const runId = session.runId ?? session.id;
	const from = effectiveStatus(interaction, runId, finding);
	const previousReason = latestTransitionOf(interaction, runId, finding.id)?.reason;
	const replaceDismiss = to === "dismissed" && from === "dismissed" && reason !== undefined && previousReason !== reason;
	const steps = decisionSteps(from, to, replaceDismiss);
	if (!steps.length) return { interaction, changed: false, from, previousReason };
	let latest = interaction;
	for (const status of steps) {
		latest = await service.interaction.transition(session.id, finding.id, {
			revision: latest.revision,
			runId,
			status,
			...(status === "dismissed" && reason ? { reason } : {}),
		});
	}
	return { interaction: latest, changed: true, from, previousReason };
};

const createController = ({
	session,
	initialInteraction,
	service,
	output,
	ansi,
	clipboardCopy,
	finish,
}: {
	session: ReviewSession;
	initialInteraction: Interaction;
	service: TuiService;
	output: TuiOutputStream;
	ansi: Ansi;
	clipboardCopy: (text: string) => Promise<boolean>;
	finish: (result: TuiResult) => void;
}) => {
	const findings = orderFindings(session);
	const runId = session.runId ?? session.id;
	let interaction = initialInteraction;
	let selectedIndex = 0;
	let mode: TuiMode = "normal";
	let statusLine = "";
	let handoff: { prompt: string; copied: boolean } | null = null;
	const undoStack: UndoEntry[] = [];

	const redraw = () => renderTuiScreen({ session, interaction, findings, selectedIndex, mode, statusLine, handoff, ansi, output });

	const mutateDecision = async (finding: Finding, to: FindingStatus, label: string, reason?: DismissReason) => {
		const result = await applyDecision({ session, interaction, service, findingId: finding.id, to, reason });
		interaction = result.interaction;
		if (!result.changed) {
			statusLine = `Already ${to}.`;
			return;
		}
		undoStack.push({ findingId: finding.id, from: result.from, fromReason: result.previousReason });
		statusLine = `${label}: ${finding.title}`;
		selectedIndex = nextUndecidedIndex(findings, interaction, runId, selectedIndex);
	};

	const undoLast = async () => {
		const last = undoStack.pop();
		if (last) {
			const target = findings.find((entry) => entry.id === last.findingId);
			const result = await applyDecision({ session, interaction, service, findingId: last.findingId, to: last.from, reason: last.fromReason });
			interaction = result.interaction;
			const index = findings.findIndex((entry) => entry.id === last.findingId);
			if (index >= 0) selectedIndex = index;
			statusLine = `Undid: ${target?.title ?? "finding"} is ${last.from}.`;
			return;
		}
		const current = findings[selectedIndex];
		if (!current || !settledStatuses.has(effectiveStatus(interaction, runId, current))) {
			statusLine = "Nothing to undo.";
			return;
		}
		interaction = (await applyDecision({ session, interaction, service, findingId: current.id, to: "open" })).interaction;
		statusLine = `Reopened: ${current.title}`;
	};

	const openHandoff = async () => {
		const payload = buildHandoff({ session, interaction });
		const copied = await clipboardCopy(payload.prompt).catch(() => false);
		handoff = { prompt: payload.prompt, copied };
		mode = "handoff";
		statusLine = "";
	};

	const handleDismiss = async (str: string | undefined, key: Key | undefined) => {
		if (key?.name === "escape" || key?.name === "backspace") {
			mode = "normal";
			statusLine = "Dismiss cancelled.";
			return;
		}
		const choice = dismissReasonChoices.find((entry) => entry.key === str);
		if (!choice) return;
		mode = "normal";
		const current = findings[selectedIndex];
		if (current) await mutateDecision(current, "dismissed", `Dismissed (${choice.label})`, choice.id);
	};

	const handleHandoff = (str: string | undefined, key: Key | undefined) => {
		if (key?.name === "escape" || str === "h") {
			mode = "normal";
			return false;
		}
		if (key?.name === "return" || str === "p") {
			finish({ action: "handoff-print", interactive: true, session, interaction, handoffPrompt: handoff?.prompt });
			return true;
		}
		if (str === "q") {
			finish({ action: "quit", interactive: true, session, interaction });
			return true;
		}
		return false;
	};

	const moveSelection = (delta: number) => {
		if (findings.length) selectedIndex = Math.max(0, Math.min(findings.length - 1, selectedIndex + delta));
		return false;
	};

	const normalActions = new Map<string, () => Promise<boolean> | boolean>([
		[
			"q",
			() => {
				finish({ action: "quit", interactive: true, session, interaction });
				return true;
			},
		],
		[
			"o",
			() => {
				finish({ action: "open", interactive: true, session, interaction });
				return true;
			},
		],
		["j", () => moveSelection(1)],
		["down", () => moveSelection(1)],
		["k", () => moveSelection(-1)],
		["up", () => moveSelection(-1)],
		[
			"h",
			async () => {
				await openHandoff();
				return false;
			},
		],
		[
			"a",
			async () => {
				const current = findings[selectedIndex];
				if (current) await mutateDecision(current, "accepted", "Accepted");
				return false;
			},
		],
		[
			"d",
			() => {
				if (findings[selectedIndex]) {
					mode = "dismiss";
					statusLine = "";
				}
				return false;
			},
		],
		[
			"u",
			async () => {
				await undoLast();
				return false;
			},
		],
	]);

	const dispatchMode = async (str: string | undefined, key: Key | undefined): Promise<boolean> => {
		if (mode === "dismiss") {
			await handleDismiss(str, key);
			return false;
		}
		if (mode === "handoff") return handleHandoff(str, key);
		const action = normalActions.get(str ?? "") ?? normalActions.get(key?.name ?? "");
		return action ? action() : false;
	};

	const handleKey = async (str: string | undefined, key: Key | undefined) => {
		if (key?.ctrl && key.name === "c") {
			finish({ action: "quit", interactive: true, session, interaction, interrupted: true });
			return true;
		}
		try {
			return await dispatchMode(str, key);
		} catch (error) {
			statusLine = ansi.red(error instanceof Error ? error.message : "Failed to save decision.");
			return false;
		}
	};

	return { redraw, handleKey, currentInteraction: () => interaction };
};

export const runTui = async (options: {
	session: ReviewSession;
	interaction: Interaction;
	service: TuiService;
	input?: TuiInputStream | undefined;
	output?: TuiOutputStream | undefined;
	env?: NodeJS.ProcessEnv | undefined;
	isTTY?: boolean | undefined;
	attachSignals?: boolean | undefined;
	clipboardCopy?: ((text: string) => Promise<boolean>) | undefined;
}): Promise<TuiResult> => {
	const input: TuiInputStream = options.input ?? process.stdin;
	const output: TuiOutputStream = options.output ?? process.stdout;
	const isTTY = options.isTTY ?? Boolean(input.isTTY && output.isTTY);
	const ansi = createAnsi(shouldUseColor({ isTTY, env: options.env }));

	if (!isTTY) {
		output.write(`${renderInlineReview({ session: options.session, interaction: options.interaction, ansi })}\n`);
		return { action: "quit", interactive: false, session: options.session, interaction: options.interaction };
	}

	const canRaw = typeof input.setRawMode === "function";
	const previousRaw = Boolean(input.isRaw);
	let cleaned = false;

	return new Promise<TuiResult>((resolve, reject) => {
		let queue = Promise.resolve();
		let controller: ReturnType<typeof createController>;

		const cleanup = () => {
			if (cleaned) return;
			cleaned = true;
			input.off("keypress", onKeypress);
			input.off("end", onInterrupt);
			input.off("close", onInterrupt);
			output.off("resize", onResize);
			if (options.attachSignals !== false) {
				process.off("SIGINT", onInterrupt);
				process.off("SIGTERM", onInterrupt);
			}
			if (canRaw) {
				try {
					input.setRawMode?.(previousRaw);
				} catch {
					// ignore closed stream when restoring raw mode
				}
			}
			input.pause?.();
			output.write(`${terminalControl.showCursor}${terminalControl.altScreenExit}`);
		};

		const finish = (result: TuiResult) => {
			cleanup();
			resolve(result);
		};

		const onInterrupt = () =>
			finish({ action: "quit", interactive: true, session: options.session, interaction: controller.currentInteraction(), interrupted: true });
		const onResize = () => controller.redraw();

		const onKeypress = (str: string | undefined, key: Key | undefined) => {
			queue = queue
				.then(async () => {
					if (cleaned) return;
					const exited = await controller.handleKey(str, key);
					if (!exited && !cleaned) controller.redraw();
				})
				.catch((error: unknown) => {
					cleanup();
					reject(error);
				});
		};

		controller = createController({
			session: options.session,
			initialInteraction: options.interaction,
			service: options.service,
			output,
			ansi,
			clipboardCopy: options.clipboardCopy ?? defaultClipboardCopy,
			finish,
		});

		try {
			emitKeypressEvents(input);
			if (canRaw) input.setRawMode?.(true);
			input.resume?.();
			output.write(`${terminalControl.altScreenEnter}${terminalControl.hideCursor}`);
			input.on("keypress", onKeypress);
			input.once("end", onInterrupt);
			input.once("close", onInterrupt);
			output.on("resize", onResize);
			if (options.attachSignals !== false) {
				process.once("SIGINT", onInterrupt);
				process.once("SIGTERM", onInterrupt);
			}
			controller.redraw();
		} catch (error) {
			cleanup();
			reject(error);
		}
	});
};
