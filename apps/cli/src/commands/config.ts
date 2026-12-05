import { configPath, loadTarget, saveProviderSecret, updateConfig } from "@hunkyard/context";
import { ModelConfigSchema, type ModelTarget, ProviderSchema, providerDefaults } from "@hunkyard/domain";
import type { CliArgs } from "../args";
import { type Command, printJson } from "../command";
import { openRepository, type Repository } from "../repository";

const numericSettings = {
	temperature: "--temperature",
	topP: "--top-p",
	contextWindow: "--context-window",
	maxTokens: "--max-tokens",
	maxReviewTokens: "--max-review-tokens",
	maxConcurrency: "--max-concurrency",
};

const modelFromArgs = ({ value }: CliArgs, target: ModelTarget) => {
	const provider = ProviderSchema.parse(value("--provider") ?? target.provider);
	const defaults = provider === target.provider ? target : providerDefaults[provider];
	const numbers = Object.entries(numericSettings).flatMap(([key, flag]) => (value(flag) === undefined ? [] : [[key, Number(value(flag))]]));
	const structuredOutput = value("--structured-output");
	return ModelConfigSchema.parse({
		...target,
		provider,
		endpoint: value("--endpoint") ?? defaults.endpoint,
		model: value("--model") ?? defaults.model,
		privacy: value("--privacy") ?? target.privacy,
		...Object.fromEntries(numbers),
		...(structuredOutput ? { structuredOutput } : {}),
	});
};

const readKeyFromStdin = async () => {
	if (process.stdin.isTTY) throw new Error("Provide the provider key through stdin; do not pass it in command arguments.");
	let input = "";
	for await (const chunk of process.stdin) {
		input += String(chunk);
		if (input.length > 4096) throw new Error("Provider key exceeds 4096 characters.");
	}
	return input.trim();
};

const cloudConsent = ({ has }: CliArgs) => {
	if (has("--allow-cloud")) return { allowCloud: true };
	if (has("--revoke-cloud")) return { allowCloud: false };
	return {};
};

const changesConfig = ({ has }: CliArgs) =>
	[
		"--provider",
		"--endpoint",
		"--model",
		"--privacy",
		"--allow-cloud",
		"--revoke-cloud",
		"--structured-output",
		...Object.values(numericSettings),
	].some(has);

export const configCommand: Command<Repository> = {
	name: "config",
	parse: async (args) => {
		const repository = await openRepository(args);
		if (args.has("--allow-cloud") && args.has("--revoke-cloud")) throw new Error("Choose allow or revoke cloud consent.");
		return repository;
	},
	run: async ({ args, root }) => {
		const target = await loadTarget(root);
		const model = modelFromArgs(args, target);
		if (args.has("--store-key") && args.has("--clear-key")) throw new Error("Choose store or clear provider key.");
		if (args.has("--store-key") || args.has("--clear-key")) {
			const key = args.has("--store-key") ? await readKeyFromStdin() : null;
			await saveProviderSecret(root, model.provider, key);
			console.log(JSON.stringify({ provider: model.provider, stored: key !== null }));
			return;
		}
		const result = changesConfig(args) ? await updateConfig(root, { model, ...cloudConsent(args) }) : target;
		printJson({ configFile: configPath(), target: result });
	},
};
