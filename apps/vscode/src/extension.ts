import type { ReviewSession } from "@hunkyard/domain";
import * as vscode from "vscode";
import { CliError, frozenFindingSource } from "./bridge";
import { buildFindingsViewState, parseWebviewAction, type WebviewAction } from "./findings-model";
import { renderFindingsHtml } from "./findings-view";
import { chooseCli, sessionLoaders } from "./session-commands";

const actionCommands: Record<Exclude<WebviewAction["type"], "openFinding">, string> = {
	review: "hunkyard.reviewStaged",
	history: "hunkyard.history",
	clear: "hunkyard.clear",
};

export const activate = (context: vscode.ExtensionContext) => {
	const output = vscode.window.createOutputChannel("Hunkyard");
	const lifecycle = new AbortController();
	let session: ReviewSession | undefined;
	let running = false;
	let view: vscode.WebviewView | undefined;
	const documents = new Map<string, string>();
	const mediaRoot = vscode.Uri.joinPath(context.extensionUri, "media");

	const renderView = () => {
		if (!view) return;
		const webview = view.webview;
		const uiFontUri = webview.asWebviewUri(vscode.Uri.joinPath(mediaRoot, "hanken-grotesk-latin-wght-normal.woff2")).toString();
		const codeFontUri = webview.asWebviewUri(vscode.Uri.joinPath(mediaRoot, "red-hat-mono-latin-wght-normal.woff2")).toString();
		webview.html = renderFindingsHtml(buildFindingsViewState(session, running), {
			cspSource: webview.cspSource,
			uiFontUri,
			codeFontUri,
		});
	};

	const reportError = (error: unknown) => {
		const message = error instanceof Error ? error.message : "Hunkyard failed.";
		output.appendLine(message);
		if (error instanceof CliError && error.details) output.appendLine(error.details);
		void vscode.window.showErrorMessage(message, "Show Output").then((choice) => {
			if (choice === "Show Output") output.show(true);
		});
	};

	const invoke = async (kind: keyof typeof sessionLoaders) => {
		if (running) {
			void vscode.window.showInformationMessage("A Hunkyard command is already running.");
			return;
		}
		try {
			const cli = await chooseCli(lifecycle.signal);
			if (!cli) return;
			running = true;
			renderView();
			const loaded = await sessionLoaders[kind](cli);
			if (!loaded) return;
			session = loaded;
			output.appendLine(
				`${loaded.status}: ${loaded.findings.length} findings. Run ${loaded.runId ?? loaded.id}. Sources are frozen; current editor lines may differ.`,
			);
			await vscode.commands.executeCommand("hunkyard.findings.focus");
		} catch (error) {
			reportError(error);
		} finally {
			running = false;
			renderView();
		}
	};

	const provider: vscode.WebviewViewProvider = {
		resolveWebviewView: (webviewView) => {
			view = webviewView;
			webviewView.webview.options = { enableScripts: true, localResourceRoots: [mediaRoot] };
			webviewView.onDidDispose(() => {
				if (view === webviewView) view = undefined;
			});
			webviewView.webview.onDidReceiveMessage((raw: unknown) => {
				const action = parseWebviewAction(raw);
				if (!action) return;
				if (action.type === "openFinding") {
					void vscode.commands.executeCommand("hunkyard.openFinding", action.id);
					return;
				}
				void vscode.commands.executeCommand(actionCommands[action.type]);
			});
			renderView();
		},
	};

	context.subscriptions.push(
		{
			dispose: () => {
				lifecycle.abort();
				documents.clear();
				view = undefined;
			},
		},
		output,
		vscode.window.registerWebviewViewProvider("hunkyard.findings", provider, {
			webviewOptions: { retainContextWhenHidden: false },
		}),
		vscode.workspace.registerTextDocumentContentProvider("hunkyard-snapshot", {
			provideTextDocumentContent: (uri) => documents.get(uri.toString()) ?? "Frozen source no longer loaded. Reopen its review.",
		}),
		vscode.commands.registerCommand("hunkyard.reviewStaged", () => invoke("review")),
		vscode.commands.registerCommand("hunkyard.history", () => invoke("history")),
		vscode.commands.registerCommand("hunkyard.clear", () => {
			session = undefined;
			documents.clear();
			renderView();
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
