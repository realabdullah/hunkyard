import { readJson } from "@hunkyard/context";
import { ShareablePolicySchema } from "@hunkyard/domain";
import type { createRuntime } from "@hunkyard/server/runtime";
import type { CliArgs } from "./args";

export type RuntimeOptions = NonNullable<Parameters<typeof createRuntime>[1]>;

const defaultEmbeddingEndpoint = "http://127.0.0.1:11434";

const assertGrantFlags = ({ command, has }: CliArgs) => {
	if (["--policy", "--allow-policy", "--semantic-model", "--semantic-endpoint", "--allow-local-embeddings"].some(has) && command !== "review")
		throw new Error("Power-user grants apply to a new review only. Omit flags to disable.");
	if (has("--policy") !== has("--allow-policy")) throw new Error("Select --policy PATH and acknowledge --allow-policy after policy-inspect.");
	if (has("--semantic-model") !== has("--allow-local-embeddings") || (has("--semantic-endpoint") && !has("--semantic-model")))
		throw new Error("Local semantic retrieval requires --semantic-model NAME --allow-local-embeddings.");
};

const sharedPolicyGrant = async ({ has, value }: CliArgs): Promise<RuntimeOptions> => {
	const file = value("--policy");
	if (!file) return {};
	console.error(
		`Shared policy permission: apply rules, exclusions and review settings from ${file} for this run only. Provider/privacy permissions remain in user configuration.`,
	);
	return { sharedPolicy: { policy: ShareablePolicySchema.parse(await readJson(file)), granted: has("--allow-policy") } };
};

const semanticRetrievalGrant = ({ has, value }: CliArgs): RuntimeOptions => {
	const model = value("--semantic-model");
	if (!model) return {};
	const endpoint = value("--semantic-endpoint") ?? defaultEmbeddingEndpoint;
	console.error(
		`Local embedding permission: redacted frozen source excerpts go to Ollama ${model} at ${endpoint}. Vectors stay in memory; no remote fallback. Final context still follows the review model destinations. Omit semantic flags to disable.`,
	);
	return { semantic: { model, endpoint, provider: "ollama", granted: has("--allow-local-embeddings") } };
};

export const reviewGrantsFromArgs = async (args: CliArgs): Promise<RuntimeOptions> => {
	assertGrantFlags(args);
	const semantic = semanticRetrievalGrant(args);
	return { ...(await sharedPolicyGrant(args)), ...semantic };
};
