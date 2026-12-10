import type { CliArgs } from "../args";
import type { Command } from "../command";
import { openRepository, type Repository, withRuntime } from "../repository";
import { renderInlineReview } from "../terminal/inline";
import { formatTriageSummary, runTui, type TuiResult } from "../terminal/tui";
import { openWorkspace } from "../workspace-server";

type TriageInput = {
	repository: Repository;
	sessionId: string;
	interactive: boolean;
};

export const finishTuiOutcome = async (args: CliArgs, root: string, sessionId: string, result: TuiResult) => {
	if (result.action === "open") {
		await openWorkspace(args, root, sessionId);
		return;
	}
	if (result.action === "handoff-print" && result.handoffPrompt) {
		console.log(result.handoffPrompt);
		return;
	}
	if (result.interactive) {
		if (result.interrupted && !process.exitCode) process.exitCode = 130;
		console.log(formatTriageSummary(result.session, result.interaction));
	}
};

export const triageCommand: Command<TriageInput> = {
	name: "triage",
	parse: async (args) => {
		if (args.has("--json")) throw new Error("--json is not supported by triage. Use export --session ... --format json.");
		if (args.has("--inline") && args.has("--tui")) throw new Error("Choose either --inline or --tui, not both.");
		const interactive = !args.has("--inline") && Boolean(process.stdin.isTTY && process.stdout.isTTY);
		const repository = await openRepository(args, { readOnly: !interactive });
		return { repository, sessionId: args.value("--session") ?? "latest", interactive };
	},
	run: async ({ repository, sessionId, interactive }) => {
		const outcome = await withRuntime(repository, interactive, async (runtime) => {
			const session = sessionId === "latest" ? (await runtime.service.list())[0] : await runtime.service.get(sessionId);
			if (!session) throw new Error(sessionId === "latest" ? "No review sessions found." : "Session not found.");
			const interaction = await runtime.service.interaction.read(session.id);
			if (!interactive) {
				console.log(renderInlineReview({ session, interaction }));
				return null;
			}
			const result = await runTui({ session, interaction, service: runtime.service });
			return { sessionId: session.id, result };
		});
		if (outcome) await finishTuiOutcome(repository.args, repository.root, outcome.sessionId, outcome.result);
	},
};
