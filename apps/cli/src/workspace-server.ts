import { execFile } from "node:child_process";
import { createServer } from "node:net";
import { recordWorkspace } from "@hunkyard/context";
import { githubRepository } from "@hunkyard/git";
import { startServer } from "@hunkyard/server/runtime";
import { startWorkspaces } from "@hunkyard/server/workspaces";
import type { CliArgs } from "./args";

type RunningServer = { origin: string; token: string; close: () => Promise<void> };

const browserLaunch = (url: string): [string, string[]] => {
	if (process.platform === "darwin") return ["open", [url]];
	if (process.platform === "win32") return ["rundll32", ["url.dll,FileProtocolHandler", url]];
	return ["xdg-open", [url]];
};

const openInBrowser = (url: string) => {
	const [launcher, launchArgs] = browserLaunch(url);
	return new Promise<void>((resolve, reject) => execFile(launcher, launchArgs, (error) => (error ? reject(error) : resolve())));
};

const stopOnSignal = (server: RunningServer) => {
	const stop = async () => {
		await server.close();
		process.exit(0);
	};
	process.once("SIGINT", () => void stop());
	process.once("SIGTERM", () => void stop());
};

const present = async (args: CliArgs, server: RunningServer, fragment = "") => {
	if (args.has("--no-browser")) {
		console.log(`Workspace: ${server.origin}\nAPI connection token (this process only): ${server.token}`);
		stopOnSignal(server);
		return;
	}
	try {
		await openInBrowser(`${server.origin}/#token=${server.token}${fragment}`);
	} catch (error) {
		await server.close();
		throw error;
	}
	console.log(`Opened Hunkyard at ${server.origin}. Keep this process running; Ctrl+C stops it.`);
	stopOnSignal(server);
};

const portFree = (port: number) =>
	new Promise<boolean>((resolve) => {
		const probe = createServer();
		probe.once("error", () => resolve(false));
		probe.listen(port, "127.0.0.1", () => probe.close(() => resolve(true)));
	});

// An explicit --port is used as given; otherwise take the first free port from 4317.
const serverPort = async (args: CliArgs) => {
	const requested = args.value("--port");
	const port = Number(requested ?? 4317);
	if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("Port must be an integer from 1024 to 65535.");
	if (requested !== undefined) return port;
	for (let candidate = port; candidate < port + 20; candidate += 1) if (await portFree(candidate)) return candidate;
	throw new Error("Ports 4317–4336 are all in use. Pass --port PORT.");
};

export const openWorkspace = async (args: CliArgs, root: string, sessionId?: string) => {
	const server = await startServer(root, await serverPort(args));
	await recordWorkspace(root, await githubRepository(root).catch(() => undefined));
	await present(args, server, sessionId ? `&session=${sessionId}` : "");
};

export const openWorkspaces = async (args: CliArgs) => present(args, await startWorkspaces(await serverPort(args)));
