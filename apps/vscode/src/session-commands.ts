import { ReviewPlanSchema, type ReviewSession, SessionSchema } from "@hunkyard/domain";
import * as vscode from "vscode";
import { assertExtensionAccess, runCli, trustedExecutable } from "./bridge";

type Cli = { folder: vscode.WorkspaceFolder; executable: string; node: string; signal: AbortSignal };

const run = (cli: Cli, args: string[]) => runCli(cli.executable, cli.folder.uri.fsPath, args, cli.signal, cli.node);
export const chooseCli = async (signal: AbortSignal): Promise<Cli | undefined> => {
	const folders = vscode.workspace.workspaceFolders ?? [];
	const folder = folders.length === 1 ? folders[0] : await vscode.window.showWorkspaceFolderPick();
	if (!folder) return undefined;
	assertExtensionAccess(vscode.workspace.isTrusted, folder.uri.scheme);
	const settings = vscode.workspace.getConfiguration("hunkyard");
	const executable = trustedExecutable(settings.inspect<string>("executable")?.globalValue);
	const node = trustedExecutable(settings.inspect<string>("nodeExecutable")?.globalValue, "node");
	return { folder, executable, node, signal };
};
const plannedReview = async (cli: Cli) => {
	const config = await run(cli, ["plan"]);
	if (!config || typeof config !== "object" || !("plan" in config) || !("fingerprint" in config) || typeof config.fingerprint !== "string")
		throw new Error("Invalid CLI target configuration.");
	return { plan: ReviewPlanSchema.parse(config.plan), fingerprint: config.fingerprint };
};
const formatRoute = (id: string, target: { provider: string; model: string; endpoint: string; privacy: string }) =>
	`${id}: ${target.provider}/${target.model} at ${target.endpoint} (${target.privacy})`;

const planDestinations = (plan: ReturnType<typeof ReviewPlanSchema.parse>) => {
	const listed = new Set<string>(plan.agents.map((route) => route.id));
	const routes = plan.agents.map((route) => formatRoute(route.id, route.target));
	for (const [id, override] of Object.entries(plan.options.agentModels)) {
		if (!override || listed.has(id)) continue;
		routes.push(
			formatRoute(id, {
				provider: override.provider ?? plan.baseTarget.provider,
				model: override.model ?? plan.baseTarget.model,
				endpoint: override.endpoint ?? plan.baseTarget.endpoint,
				privacy: plan.baseTarget.privacy,
			}),
		);
	}
	return routes.join("; ");
};

const reviewStaged = async (cli: Cli): Promise<ReviewSession | undefined> => {
	const { plan, fingerprint } = await plannedReview(cli);
	const destinations = planDestinations(plan);
	const consent = await vscode.window.showWarningMessage(
		`Review staged Git changes in ${cli.folder.uri.fsPath}? Source, rules and related frozen context go to ${destinations}. Uses existing CLI consent; no code edits or publication.`,
		{ modal: true },
		"Review staged changes",
	);
	if (consent !== "Review staged changes") return undefined;
	assertExtensionAccess(vscode.workspace.isTrusted, cli.folder.uri.scheme);
	return SessionSchema.parse(await run(cli, ["review", "--staged", "--expected-plan", fingerprint]));
};
const pickFromHistory = async (cli: Cli): Promise<ReviewSession | undefined> => {
	const consent = await vscode.window.showInformationMessage(
		"Read retained review source and findings from this workspace locally? Nothing is uploaded.",
		{ modal: true },
		"Read history",
	);
	if (consent !== "Read history") return undefined;
	const raw = await run(cli, ["sessions"]);
	if (!Array.isArray(raw)) throw new Error("Invalid history response.");
	const sessions = raw.map((entry: unknown) => SessionSchema.parse(entry));
	const selected = await vscode.window.showQuickPick(
		sessions.map((entry) => ({
			label: `${entry.status} · ${entry.findings.length} findings`,
			description: entry.id,
			session: entry,
		})),
	);
	return selected?.session;
};
export const sessionLoaders = { review: reviewStaged, history: pickFromHistory };
