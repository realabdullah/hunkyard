import type { Command } from "../command";
import { serveMcpStdio } from "../mcp-server";
import { openRepository, type Repository, withRuntime } from "../repository";

type McpInput = { repository: Repository; includeOpen: boolean };

export const mcpCommand: Command<McpInput> = {
	name: "mcp",
	parse: async (args) => ({
		repository: await openRepository(args, { readOnly: true }),
		includeOpen: args.has("--include-open"),
	}),
	run: ({ repository, includeOpen }) => {
		const previousLog = console.log;
		console.log = console.error;
		return withRuntime(repository, false, async (runtime) => {
			await serveMcpStdio(
				{
					listSessions: () => runtime.service.list(),
					getSession: (id) => runtime.service.get(id),
					readInteraction: (id) => runtime.service.interaction.read(id),
				},
				{ includeOpen },
			);
		}).finally(() => {
			console.log = previousLog;
		});
	},
};
