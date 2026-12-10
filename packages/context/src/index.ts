export { collectContext } from "./collect-context";
export {
	configPath,
	globalRules,
	loadReviewOptions,
	loadTarget,
	readJson,
	repositoryKey,
	updateConfig,
} from "./config";
export { ingestDiagnostics, parseDiagnosticsText, readParsedDiagnostics } from "./diagnostics";
export { grammarSources } from "./graph/languages";
export { scopedInstructions } from "./instructions";
export {
	approveLearnedRule,
	dismissLearnedSuggestion,
	isHunkyardRuleSourceEnabled,
	readApprovedLearnedRules,
	readDismissedSuggestions,
	removeLearnedRule,
} from "./learned-rules";
export { projectSettings, resolvePolicy } from "./policy";

import { resolvePolicy } from "./policy";
export const resolveInstructions = async (root: string): Promise<string[]> => (await resolvePolicy(root)).instructions;

export { migrateUserConfig } from "./migrations";
export {
	loadAuthorizedProviderSecret,
	loadProviderSecret,
	providerSecretPath,
	saveProviderSecret,
} from "./secrets";
export type { SemanticRetriever } from "./semantic";
export { semanticRank } from "./semantic";
export { withSharedPolicy } from "./shared-policy";
export { createSnapshotTools } from "./snapshot-tools";
export { listWorkspaces, recordWorkspace } from "./workspaces";
