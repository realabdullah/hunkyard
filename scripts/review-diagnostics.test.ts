import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RejectedReviewOutput } from '@hunkyard/agents';
import { expect, test, vi } from 'vitest';
import { reviewDiagnosticWriter } from '../apps/server/src/review-diagnostics';

const output: RejectedReviewOutput = {
  snapshotId: '00000000-0000-4000-8000-000000000001',
  diffHash: 'a'.repeat(64),
  attempt: 2,
  category: 'evidence-mismatch',
  provider: 'ollama',
  model: 'fixture',
  response: 'invalid evidence',
  feedback: 'expected frozen source line',
};

test('opt-in diagnostics are private, bounded, and refuse linked storage', async () => {
  const root = await mkdtemp(join(tmpdir(), 'hunkyard-diagnostics-test-'));
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const writer = reviewDiagnosticWriter(root);
    await writer({ ...output, response: 'x'.repeat(100000) });
    const directory = join(root, '.hunkyard', 'diagnostics');
    const [name] = await readdir(directory);
    if (!name) throw new Error('Missing diagnostic');
    const path = join(directory, name);
    const trace = JSON.parse(await readFile(path, 'utf8'));
    expect(trace.response).toHaveLength(65536);
    expect(trace.responseTruncated).toBe(true);
    expect(trace.feedback).toBe(output.feedback);
    if (process.platform !== 'win32') expect((await stat(path)).mode & 0o777).toBe(0o600);
    const fakeKey = `sk-${'x'.repeat(24)}`;
    await writer({ ...output, response: `password=fixture-secret ${fakeKey}` });
    const redactedName = (await readdir(directory)).find((entry) => entry !== name);
    if (!redactedName) throw new Error('Missing second diagnostic');
    const redacted = await readFile(join(directory, redactedName), 'utf8');
    expect(redacted).not.toContain('fixture-secret');
    expect(redacted).not.toContain(fakeKey);
    expect(redacted).toContain('[REDACTED]');
    await rm(directory, { recursive: true });
    const outside = join(root, 'linked-target');
    await mkdir(outside);
    await symlink(outside, directory, 'dir');
    await expect(writer(output)).rejects.toThrow('Unsafe diagnostic directory');
    expect(await readdir(outside)).toEqual([]);
  } finally {
    warn.mockRestore();
    await rm(root, { recursive: true, force: true });
  }
});
