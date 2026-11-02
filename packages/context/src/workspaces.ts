import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { type WorkspaceRegistry, WorkspaceRegistrySchema } from '@hunkyard/domain';
import { configPath, readJson } from './config';

const registryPath = () => join(dirname(configPath()), 'workspaces.json');
const empty: WorkspaceRegistry = { version: 1, recent: [] };

export const listWorkspaces = async (): Promise<WorkspaceRegistry['recent']> => {
  try {
    const parsed = WorkspaceRegistrySchema.safeParse(await readJson(registryPath()));
    return parsed.success ? parsed.data.recent : empty.recent;
  } catch {
    return empty.recent;
  }
};

/** Remembers a repository root, newest first. Failures never block opening a workspace. */
export const recordWorkspace = async (root: string, repository?: string): Promise<void> => {
  try {
    const previous = await listWorkspaces();
    const recent = [
      { root, ...(repository ? { repository } : {}), openedAt: new Date().toISOString() },
      ...previous.filter((entry) => entry.root !== root),
    ].slice(0, 50);
    const path = registryPath();
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const temp = `${path}.${process.pid}.tmp`;
    await writeFile(temp, `${JSON.stringify({ version: 1, recent }, null, 2)}\n`, { mode: 0o600 });
    await rename(temp, path);
  } catch {
    // The list is a convenience only.
  }
};
