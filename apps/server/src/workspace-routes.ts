import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, resolve } from "node:path";
import { listWorkspaces } from "@hunkyard/context";
import { WorkspaceOpenRequestSchema } from "@hunkyard/domain";
import { getRepoRoot, githubRepository } from "@hunkyard/git";
import { type Route, readBody, routeFor } from "./http";
import { workspacesHtml, workspacesPolicy, workspacesScript, workspacesStyles } from "./workspaces-page";

export type WorkspaceLauncher = { open: (root: string, pullRequest?: string) => Promise<string> };

const launcherRoute = routeFor<WorkspaceLauncher>();
const pullRequestLink = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/pull\/(\d+)\/?$/;

const expandHome = (path: string) => resolve(path === "~" || path.startsWith("~/") ? path.replace("~", homedir()) : path);
const isDirectory = async (path: string) => (await stat(path).catch(() => null))?.isDirectory() === true;
export const repositoryOf = (root: string) => githubRepository(root).catch(() => undefined);

const findClone = async (repository: string, folder: string | undefined) => {
	const wanted = repository.toLowerCase();
	const candidates = folder
		? [expandHome(folder)]
		: (await listWorkspaces()).filter((entry) => entry.repository?.toLowerCase() === wanted).map((entry) => entry.root);
	for (const candidate of candidates) {
		if (!(await isDirectory(candidate))) continue;
		const root = await getRepoRoot(candidate).catch(() => null);
		if (!root) continue;
		if ((await repositoryOf(root))?.toLowerCase() === wanted) return root;
		if (folder) throw new Error(`That folder is not a clone of ${repository}.`);
	}
	return undefined;
};

export const workspaceRoutes: Route<WorkspaceLauncher>[] = [
	launcherRoute("GET", "/api/hub/recent", async (c) => {
		const found = await Promise.all(
			(await listWorkspaces()).map(async (entry) =>
				(await isDirectory(entry.root)) ? { root: entry.root, name: basename(entry.root), repository: entry.repository ?? null } : null,
			),
		);
		return c.json(found.filter((entry) => entry !== null));
	}),
	launcherRoute("POST", "/api/hub/open", async (c, { open }) => {
		const request = await readBody(c, WorkspaceOpenRequestSchema);
		const match = request.input.match(pullRequestLink);
		if (!match) {
			if (request.folder) throw new Error("Paste a GitHub pull request link, or just a folder.");
			return c.json({ url: await open(await getRepoRoot(expandHome(request.input))) });
		}
		const repository = match[1] ?? "";
		const root = await findClone(repository, request.folder);
		if (!root) return c.json({ needsFolder: true, repository });
		return c.json({ url: await open(root, request.input) });
	}),
	launcherRoute("GET", "/hub.js", (c) => c.body(workspacesScript, 200, { "Content-Type": "application/javascript" })),
	launcherRoute("GET", "/hub.css", (c) => c.body(workspacesStyles, 200, { "Content-Type": "text/css" })),
	launcherRoute("GET", "/", (c) => c.html(workspacesHtml, 200, { "Content-Security-Policy": workspacesPolicy })),
];
