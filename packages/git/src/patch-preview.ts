import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runBytes } from './commands';

/** Git computes contextual hunks; application still uses the exact replacement and base hash. */
export const patchPreview = async (root: string, file: string, before: string, after: string) => {
  const dir = await mkdtemp(join(tmpdir(), 'hunkyard-diff-'));
  try {
    const oldPath = join(dir, 'before');
    const newPath = join(dir, 'after');
    await writeFile(oldPath, before, { mode: 0o600 });
    await writeFile(newPath, after, { mode: 0o600 });
    const diff = (
      await runBytes(
        root,
        [
          '-c',
          'diff.algorithm=myers',
          '-c',
          'diff.suppressBlankEmpty=false',
          'diff',
          '--no-index',
          '--no-ext-diff',
          '--no-textconv',
          '--no-color',
          '--text',
          '--unified=3',
          '--output-indicator-new=+',
          '--output-indicator-old=-',
          '--output-indicator-context= ',
          '--',
          oldPath,
          newPath,
        ],
        { expectedExitCodes: [0, 1] },
      )
    ).toString('utf8');
    const hunk = diff.indexOf('\n@@ ');
    if (hunk < 0) throw new Error('Patch makes no textual change.');
    const label = JSON.stringify(file);
    return `--- ${label}\n+++ ${label}\n${diff.slice(hunk + 1)}`;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
};
