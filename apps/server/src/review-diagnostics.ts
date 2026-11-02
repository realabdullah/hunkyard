import { randomUUID } from 'node:crypto';
import { lstat, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { RejectedReviewOutput } from '@hunkyard/agents';
import { redactSecrets } from '@hunkyard/domain';

/** Explicitly enabled local debugging, independent of review history and provider requests. */
export const reviewDiagnosticWriter =
  (root: string) =>
  async (output: RejectedReviewOutput): Promise<void> => {
    const directory = join(root, '.hunkyard', 'diagnostics');
    for (const path of [join(root, '.hunkyard'), directory]) {
      await mkdir(path, { recursive: true, mode: 0o700 });
      const stat = await lstat(path);
      if (!stat.isDirectory() || stat.isSymbolicLink())
        throw new Error('Unsafe diagnostic directory.');
    }
    const response = output.response;
    const limit = 65536;
    const trace = {
      ...output,
      model: redactSecrets(output.model),
      response: response === null ? null : redactSecrets(response).slice(0, limit),
      responseTruncated: response !== null && response.length > limit,
      feedback: redactSecrets(output.feedback),
    };
    const path = join(directory, `rejected-${randomUUID()}.json`);
    await writeFile(path, JSON.stringify(trace, null, 2), { mode: 0o600, flag: 'wx' });
    console.warn(`Rejected review output saved locally: ${path}`);
  };
