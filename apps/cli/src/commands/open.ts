import { getRepoRoot } from "@hunkyard/git";
import type { CliArgs } from "../args";
import type { Command } from "../command";
import { openRepository, type Repository } from "../repository";
import { openWorkspace, openWorkspaces } from "../workspace-server";

const needsLauncher = async ({ has, value }: CliArgs) => {
	if (has("--hub")) return true;
	if (value("--repo") || process.env.HUNKYARD_REPO) return false;
	return getRepoRoot(process.cwd()).then(
		() => false,
		() => true,
	);
};

export const openCommand: Command<{ launcher: CliArgs } | { repository: Repository }> = {
	name: "open",
	parse: async (args) => ((await needsLauncher(args)) ? { launcher: args } : { repository: await openRepository(args) }),
	run: async (input) => {
		if ("launcher" in input) return openWorkspaces(input.launcher);
		return openWorkspace(input.repository.args, input.repository.root);
	},
};
