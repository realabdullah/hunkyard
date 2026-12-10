import { join } from "node:path";
import { buildHandoff } from "@hunkyard/core";
import { type HandoffStatusFilter, HandoffStatusFilterSchema, RetentionRequestSchema, RevisionRequestSchema } from "@hunkyard/domain";
import { backupHistory, migrateFileHistory, restoreHistory } from "@hunkyard/storage";
import type { CliArgs } from "../args";
import { type Command, printJson, requireFile } from "../command";
import { openRepository, type Repository, withRuntime } from "../repository";

type FileInput = { repository: Repository; file: string };
type SessionInput = { repository: Repository; sessionId: string };
type ExportInput = { repository: Repository; sessionId: string; format: "json" | "agent-prompt"; status: HandoffStatusFilter };

export const requireSession = ({ value }: CliArgs) => {
	const sessionId = value("--session");
	if (!sessionId) throw new Error("--session UUID is required.");
	return sessionId;
};

const parseSession = async (args: CliArgs): Promise<SessionInput> => {
	const repository = await openRepository(args);
	return { repository, sessionId: requireSession(args) };
};

const parseExport = async (args: CliArgs): Promise<ExportInput> => {
	const format = args.value("--format") ?? "json";
	if (format !== "json" && format !== "agent-prompt") throw new Error(`Invalid --format "${format}". Expected json or agent-prompt.`);
	const rawStatus = args.value("--status");
	if (format === "json" && rawStatus !== undefined) throw new Error("--status applies only to --format agent-prompt.");
	if (format === "agent-prompt" && args.has("--include-source")) throw new Error("--include-source applies only to --format json.");
	const parsedStatus = HandoffStatusFilterSchema.safeParse(rawStatus ?? "accepted");
	if (!parsedStatus.success) throw new Error(`Invalid --status "${rawStatus ?? ""}". Expected accepted, open, or all.`);
	const repository = await openRepository(args, { readOnly: true });
	return { repository, sessionId: requireSession(args), format, status: parsedStatus.data };
};

export const parseFile = async (args: CliArgs): Promise<FileInput> => {
	const repository = await openRepository(args, { acceptsPlugin: true });
	return { repository, file: requireFile(args) };
};

export const sessionsCommand: Command<Repository> = {
	name: "sessions",
	parse: (args) => openRepository(args),
	run: (repository) =>
		withRuntime(repository, false, async (runtime) => {
			const sessions = await runtime.service.list();
			if (repository.args.has("--json")) return printJson(sessions);
			const lines = sessions.map(
				(session) => `${session.id}  ${session.status}  ${session.target.provider}/${session.target.model}  ${session.snapshot.files.length} files`,
			);
			console.log(lines.join("\n") || "No reviews yet.");
		}),
};

export const storageCommand: Command<Repository> = {
	name: "storage",
	parse: (args) => openRepository(args),
	run: (repository) => withRuntime(repository, false, async (runtime) => printJson(await runtime.service.usage())),
};

export const exportCommand: Command<ExportInput> = {
	name: "export",
	parse: parseExport,
	run: ({ repository, sessionId, format, status }) =>
		withRuntime(repository, false, async (runtime) => {
			const session = sessionId === "latest" ? (await runtime.service.list())[0] : await runtime.service.get(sessionId);
			if (!session) throw new Error(sessionId === "latest" ? "No review sessions found." : "Session not found.");
			if (format === "json") {
				printJson(await runtime.service.export(session.id, !repository.args.has("--include-source")));
				return;
			}
			const interaction = await runtime.service.interaction.read(session.id);
			const payload = buildHandoff({ session, interaction, status });
			if (repository.args.has("--json")) return printJson(payload);
			console.log(payload.prompt);
		}),
};

export const deleteCommand: Command<SessionInput> = {
	name: "delete",
	parse: parseSession,
	run: ({ repository, sessionId }) =>
		withRuntime(repository, true, async (runtime) => {
			const { revision } = RevisionRequestSchema.parse({ revision: Number(repository.args.value("--revision")) });
			if (!(await runtime.service.delete(sessionId, revision))) throw new Error("Session not found.");
			console.log(JSON.stringify({ deleted: true }));
		}),
};

export const retainCommand: Command<Repository> = {
	name: "retain",
	parse: (args) => openRepository(args),
	run: (repository) =>
		withRuntime(repository, true, async (runtime) => {
			const { value } = repository.args;
			const options = RetentionRequestSchema.parse({ before: value("--before"), keepLatest: Number(value("--keep-latest")) });
			console.log(JSON.stringify({ deleted: await runtime.service.prune(options) }));
		}),
};

export const migrateHistoryCommand: Command<Repository> = {
	name: "migrate-history",
	parse: (args) => openRepository(args),
	run: async ({ root }) => {
		const result = await migrateFileHistory(root);
		printJson({ ...result, destination: join(root, ".hunkyard", "sqlite", "history.db"), originalsPreserved: true });
	},
};

export const backupCommand: Command<FileInput> = {
	name: "backup",
	parse: parseFile,
	run: async ({ repository, file }) => printJson(await backupHistory(repository.root, file)),
};

export const restoreCommand: Command<FileInput> = {
	name: "restore",
	parse: parseFile,
	run: async ({ repository, file }) => printJson(await restoreHistory(repository.root, file)),
};
