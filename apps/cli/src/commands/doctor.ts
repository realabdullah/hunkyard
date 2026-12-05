import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { agentCliToken, inspectAgentCli, probeModel, validateTarget } from "@hunkyard/agents";
import { loadAuthorizedProviderSecret, loadTarget } from "@hunkyard/context";
import { isAgentCliProvider, type ModelTarget } from "@hunkyard/domain";
import { type Command, printJson } from "../command";
import { openRepository, type Repository, type Runtime, withRuntime } from "../repository";

const providerSecrets = (root: string) => (selected: ModelTarget) => loadAuthorizedProviderSecret(root, selected);

const historyWarnings = async (root: string, runtime: Runtime) => {
	const warnings: string[] = [];
	const legacy = await lstat(join(root, ".hunkyard", "sessions")).then(
		() => true,
		() => false,
	);
	if (legacy) warnings.push("Legacy sessions remain in .hunkyard/sessions and are not verified or migrated.");
	for (const session of await runtime.service.list())
		if (["queued", "running"].includes(session.status)) warnings.push(`Interrupted session ${session.id}: cancel it in the workspace.`);
	return warnings;
};

const inspectCli = async (root: string, target: ModelTarget, warnings: string[]) => {
	if (!isAgentCliProvider(target.provider)) return undefined;
	const cli = await inspectAgentCli(target, await agentCliToken(target, providerSecrets(root)));
	if (!cli.login.origin) return cli;
	const configured = new URL(target.endpoint).origin;
	if (cli.login.origin !== configured)
		warnings.push(
			`${target.provider} is logged in for ${cli.login.origin}, but this repository is configured for ${configured}. Run config with --endpoint ${cli.login.origin} --allow-cloud.`,
		);
	return cli;
};

const diagnose = async ({ args, root }: Repository, target: ModelTarget, warnings: string[]) => {
	validateTarget(target);
	const cli = await inspectCli(root, target, warnings);
	const probe = args.has("--no-probe") ? undefined : await probeModel(target, undefined, undefined, providerSecrets(root));
	printJson({ ok: probe ? probe.ready : true, root, node: process.version, target, warnings, ...(cli ? { cli } : {}), probe });
	if (probe && !probe.ready) process.exitCode = 1;
};

export const doctorCommand: Command<Repository> = {
	name: "doctor",
	parse: (args) => openRepository(args),
	run: (repository) =>
		withRuntime(repository, false, async (runtime) => {
			const target = await loadTarget(repository.root);
			const warnings = await historyWarnings(repository.root, runtime);
			try {
				await diagnose(repository, target, warnings);
			} catch (error) {
				printJson({ ok: false, root: repository.root, target, warnings, error: error instanceof Error ? error.message : "Probe failed" });
				process.exitCode = 1;
			}
		}),
};
