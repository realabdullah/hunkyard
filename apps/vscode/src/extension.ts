import type { ReviewSession } from "@hunkyard/domain";
import * as vscode from "vscode";
import { frozenFindingSource } from "./bridge";
import { chooseCli, sessionLoaders } from "./session-commands";

export const activate = (context: vscode.ExtensionContext) => {
	const output = vscode.window.createOutputChannel("Hunkyard");
	const changed = new vscode.EventEmitter<void>();
	const lifecycle = new AbortController();
	let session: ReviewSession | undefined;
	let running = false;
	const documents = new Map<string, string>();
	const invoke = async (kind: keyof typeof sessionLoaders) => {
		if (running) {
			void vscode.window.showInformationMessage("A Hunkyard command is already running.");
			return;
		}
		try {
			const cli = await chooseCli(lifecycle.signal);
			if (!cli) return;
			running = true;
			const loaded = await sessionLoaders[kind](cli);
			if (!loaded) return;
			session = loaded;
			changed.fire();
			output.appendLine(
				`${loaded.status}: ${loaded.findings.length} findings. Run ${loaded.runId ?? loaded.id}. Sources are frozen; current editor lines may differ.`,
			);
			await vscode.commands.executeCommand("hunkyard.findings.focus");
		} catch (error) {
			const message = error instanceof Error ? error.message : "Hunkyard failed.";
			output.appendLine(message);
			void vscode.window.showErrorMessage(message);
		} finally {
			running = false;
		}
	};
	const tree: vscode.TreeDataProvider<string> = {
		onDidChangeTreeData: changed.event,
		getChildren: () => session?.findings.map((entry) => entry.id) ?? [],
		getTreeItem: (id) => {
			const finding = session?.findings.find((entry) => entry.id === id);
			const item = new vscode.TreeItem(finding ? `${finding.severity}: ${finding.title}` : id);
			item.description = finding ? `${finding.file}:${finding.line} (${finding.side}, frozen)` : "";
			item.tooltip = finding ? `${finding.explanation}\nEvidence: ${finding.evidence}\nRecommendation: ${finding.recommendation}` : "";
			item.command = {
				command: "hunkyard.openFinding",
				title: "Open frozen source",
				arguments: [id],
			};
			return item;
		},
	};
	context.subscriptions.push(
		{
			dispose: () => {
				lifecycle.abort();
				documents.clear();
			},
		},
		output,
		changed,
		vscode.window.registerTreeDataProvider("hunkyard.findings", tree),
		vscode.workspace.registerTextDocumentContentProvider("hunkyard-snapshot", {
			provideTextDocumentContent: (uri) => documents.get(uri.toString()) ?? "Frozen source no longer loaded. Reopen its review.",
		}),
		vscode.commands.registerCommand("hunkyard.reviewStaged", () => invoke("review")),
		vscode.commands.registerCommand("hunkyard.history", () => invoke("history")),
		vscode.commands.registerCommand("hunkyard.clear", () => {
			session = undefined;
			documents.clear();
			changed.fire();
		}),
		vscode.commands.registerCommand("hunkyard.openFinding", async (id: string) => {
			if (!session || !vscode.workspace.isTrusted) return;
			const source = frozenFindingSource(session, id);
			const uri = vscode.Uri.from({
				scheme: "hunkyard-snapshot",
				path: `/${session.runId ?? session.id}/${source.path}`,
				query: id,
			});
			documents.set(uri.toString(), source.text);
			const doc = await vscode.workspace.openTextDocument(uri);
			const line = Math.max(0, Math.min(source.line - 1, doc.lineCount - 1));
			await vscode.window.showTextDocument(doc, {
				selection: new vscode.Range(line, 0, line, 0),
				preview: true,
			});
		}),
	);
};
