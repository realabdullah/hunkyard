import { constants } from 'node:fs';
import { lstat, mkdir, open } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { git } from './commands';

const patterns = ['/.hunkyard/', '*.hunkyard-*.bak', '*.hunkyard-*.tmp'];

/** Local metadata only: keep generated history and patch backups out of ordinary git add. */
export const ensureLocalExcludes = async (root: string) => {
  const path = resolve(root, (await git(root, 'rev-parse', '--git-path', 'info/exclude')).trim());
  const parent = dirname(path);
  await mkdir(parent, { recursive: true });
  if (!(await lstat(parent)).isDirectory())
    throw new Error('Git info directory must be a real directory.');
  const file = await open(
    path,
    constants.O_RDWR | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW,
    0o600,
  );
  try {
    const stat = await file.stat();
    if ((await lstat(path)).isSymbolicLink())
      throw new Error('Git exclude file must not be a symlink.');
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1024 * 1024)
      throw new Error('Git exclude file must be a regular file under 1 MB.');
    const content = await file.readFile('utf8');
    const existing = new Set(content.split(/\r?\n/));
    const missing = patterns.filter((pattern) => !existing.has(pattern));
    if (missing.length)
      await file.write(`\n# Hunkyard local generated data\n${missing.join('\n')}\n`);
  } finally {
    await file.close();
  }
};
