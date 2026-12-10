import type { ReviewProgress } from "@hunkyard/core";
import type { AgentId } from "@hunkyard/domain";
import { createAnsi, shouldUseColor, terminalControl, truncateAnsi } from "./ansi";

export type ProgressStream = NodeJS.WritableStream & {
	isTTY?: boolean;
	columns?: number;
};

export type ProgressReporterOptions = {
	agents: AgentId[];
	active?: boolean | undefined;
	stream?: ProgressStream | undefined;
	isTTY?: boolean | undefined;
	env?: NodeJS.ProcessEnv | undefined;
	now?: (() => number) | undefined;
	tickMs?: number | undefined;
};

type AgentState = {
	id: string;
	status: "queued" | "running" | "completed" | "failed" | "cancelled";
	stage?: string | undefined;
};

const frames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const agentMessagePattern = /^(\w+): (started|completed|failed|cancelled|retry|(?:request|tool|response|repair) \(attempt \d+\))$/;
const singleAgentStagePattern = /^(request|tool|response|repair) \(attempt \d+\)$/;

const formatElapsed = (elapsedMs: number) => {
	const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
	const minutes = Math.floor(totalSeconds / 60);
	const seconds = String(totalSeconds % 60).padStart(2, "0");
	return `${minutes}:${seconds}`;
};

const extractStage = (detail: string): string | undefined => {
	if (detail === "retry") return "retry";
	const match = detail.match(/^(request|tool|response|repair)\b/);
	return match?.[1];
};

const applyMessage = (states: Map<string, AgentState>, defaultAgent: string, message: string) => {
	const matched = agentMessagePattern.exec(message);
	if (matched) {
		const id = matched[1];
		const detail = matched[2];
		if (!id || !detail) return;
		if (detail === "completed" || detail === "failed" || detail === "cancelled") {
			states.set(id, { id, status: detail, stage: undefined });
			return;
		}
		states.set(id, { id, status: "running", stage: detail === "started" ? undefined : extractStage(detail) });
		return;
	}
	const single = singleAgentStagePattern.exec(message);
	if (!single) return;
	const current = states.get(defaultAgent) ?? { id: defaultAgent, status: "queued" };
	states.set(defaultAgent, { ...current, status: "running", stage: single[1] });
};

export const createProgressReporter = ({
	agents,
	active = true,
	stream = process.stderr,
	isTTY = Boolean(stream.isTTY),
	env = process.env,
	now = () => Date.now(),
	tickMs = 200,
}: ProgressReporterOptions) => {
	if (!active || !isTTY) {
		return { update: (_progress: ReviewProgress) => {}, stop: () => {} };
	}

	const ansi = createAnsi(shouldUseColor({ isTTY, env }));
	const list = agents.length ? agents : (["correctness"] as AgentId[]);
	const states = new Map<string, AgentState>(list.map((id) => [id, { id, status: "queued" }]));
	const defaultAgent = list[0] ?? "correctness";
	const startedAt = now();
	let frameIndex = 0;
	let stopped = false;

	const formatAgent = (entry: AgentState) => {
		if (entry.status === "completed") return ansi.green(`✓ ${entry.id}`);
		if (entry.status === "failed" || entry.status === "cancelled") return ansi.red(`✗ ${entry.id}`);
		if (entry.status === "running") {
			const detail = entry.stage ? ` (${entry.stage})` : "";
			return ansi.cyan(`● ${entry.id}${detail}`);
		}
		return ansi.dim(`○ ${entry.id}`);
	};

	const render = () => {
		if (stopped) return;
		const spinner = ansi.cyan(frames[frameIndex % frames.length] ?? "●");
		const elapsed = ansi.dim(formatElapsed(now() - startedAt));
		const line = `${spinner} ${ansi.bold("Reviewing")}  ${[...states.values()].map(formatAgent).join("  ")}  ${elapsed}`;
		const maxWidth = Math.max(20, (stream.columns ?? 80) - 1);
		stream.write(`${terminalControl.clearLine}${truncateAnsi(line, maxWidth)}`);
	};

	const timer =
		tickMs > 0
			? setInterval(() => {
					frameIndex += 1;
					render();
				}, tickMs)
			: null;
	timer?.unref();
	render();

	return {
		update: (progress: ReviewProgress) => {
			if (stopped) return;
			for (const entry of progress.orchestration?.agents ?? []) {
				const prev = states.get(entry.id);
				const status = entry.status;
				const stage = status === "running" ? prev?.stage : undefined;
				states.set(entry.id, { id: entry.id, status, stage });
			}
			applyMessage(states, defaultAgent, progress.message);
			render();
		},
		stop: () => {
			if (stopped) return;
			stopped = true;
			if (timer) clearInterval(timer);
			stream.write(terminalControl.clearLine);
		},
	};
};
