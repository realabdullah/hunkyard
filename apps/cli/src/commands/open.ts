import { getRepoRoot } from "@hunkyard/git";
import type { CliArgs } from "../args";
import type { Command } from "../command";
import { openRepository, type Repository } from "../repository";
import { openHub, openWorkspace } from "../workspace-server";

const needsHub = async ({ has, value }: CliArgs) => {
	if (has("--hub")) return true;
	if (value("--repo") || process.env.HUNKYARD_REPO) return false;
	return getRepoRoot(process.cwd()).then(
		() => false,
		() => true,
	);
};

export const openCommand: Command<{ hub: CliArgs } | { repository: Repository }> = {
	name: "open",
	parse: async (args) => ((await needsHub(args)) ? { hub: args } : { repository: await openRepository(args) }),
	run: async (input) => {
		if ("hub" in input) return openHub(input.hub);
		return openWorkspace(input.repository.args, input.repository.root);
	},
};
