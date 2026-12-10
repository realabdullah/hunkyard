import type { Command } from "./command";
import { configCommand } from "./commands/config";
import { doctorCommand } from "./commands/doctor";
import {
	backupCommand,
	deleteCommand,
	exportCommand,
	migrateHistoryCommand,
	restoreCommand,
	retainCommand,
	sessionsCommand,
	storageCommand,
} from "./commands/history";
import { analyticsCommand, planCommand, presetsCommand } from "./commands/insights";
import { mcpCommand } from "./commands/mcp";
import { openCommand } from "./commands/open";
import { policyInspectCommand, policyLintCommand } from "./commands/policy";
import { rerunCommand, reviewCommand } from "./commands/review";
import { triageCommand } from "./commands/triage";

export const commands = new Map<string, Command<unknown>>(
	[
		openCommand,
		reviewCommand,
		rerunCommand,
		triageCommand,
		configCommand,
		doctorCommand,
		sessionsCommand,
		storageCommand,
		exportCommand,
		mcpCommand,
		deleteCommand,
		retainCommand,
		migrateHistoryCommand,
		backupCommand,
		restoreCommand,
		policyInspectCommand,
		policyLintCommand,
		planCommand,
		analyticsCommand,
		presetsCommand,
	].map((command) => [command.name, command]),
);
