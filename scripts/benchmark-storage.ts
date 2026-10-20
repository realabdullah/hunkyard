import { createHash } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createReviewService } from '@hunkyard/core';
import { ModelTargetSchema, ReviewOptionsSchema } from '@hunkyard/domain';
import { captureStaged } from '@hunkyard/git';
import { createSqliteSessionStore } from '@hunkyard/storage';
import { createGitFixture } from '../packages/testing/src/git-fixture';

// Times the storage calls a running review makes against a large frozen snapshot.
const files = Number(process.argv[2] ?? 171);
const lines = Number(process.argv[3] ?? 60);
const rounds = 5;

const fixture = await createGitFixture();
try {
  // Modify one line per committed file so both sides of every source are retained.
  const write = (head: string) =>
    Promise.all(
      Array.from({ length: files }, (_, file) =>
        writeFile(
          join(fixture.root, 'src', `module-${file}.ts`),
          [
            head,
            ...Array.from(
              { length: lines },
              (_, line) => `export const value${line} = ${file * lines + line}; // synthetic\n`,
            ),
          ].join(''),
        ),
      ),
    );
  await mkdir(join(fixture.root, 'src'));
  await write('export const revision = 1;\n');
  await fixture.git('add', '.');
  await fixture.git('commit', '-qm', 'base');
  await write('export const revision = 2;\n');
  await fixture.git('add', '.');
  const snapshot = await captureStaged(fixture.root);
  const bundle = { version: 1 as const, instructions: [], sources: [], exclusions: [] };
  const store = createSqliteSessionStore(snapshot.repoRoot);
  const service = createReviewService({
    root: snapshot.repoRoot,
    store,
    captureStaged: async () => snapshot,
    resolvePolicy: async () => ({
      ...bundle,
      hash: createHash('sha256').update(JSON.stringify(bundle)).digest('hex'),
    }),
    loadTarget: async () =>
      ModelTargetSchema.parse({ repository: snapshot.repoRoot, cloudConsent: false }),
    loadReviewOptions: async () => ReviewOptionsSchema.parse({}),
    agent: { review: async () => [] },
  });
  const queued = await service.start({}, { agentModels: {}, profile: 'standard', verify: false });
  const runId = queued.runId ?? queued.id;
  const { id } = queued;
  await store.save({ ...queued, revision: queued.revision + 1, status: 'running' });
  const time = async (label: string, operation: (round: number) => Promise<unknown>) => {
    const samples: number[] = [];
    for (let round = 0; round < rounds; round++) {
      const started = performance.now();
      await operation(round);
      samples.push(performance.now() - started);
    }
    samples.sort((a, b) => a - b);
    console.log(
      `${label.padEnd(28)} median ${samples[Math.floor(rounds / 2)]?.toFixed(1)} ms  max ${samples.at(-1)?.toFixed(1)} ms`,
    );
  };
  const bytes = JSON.stringify(snapshot).length;
  console.log(`snapshot: ${snapshot.files.length} files, ${(bytes / 1e6).toFixed(2)} MB`);
  await time('get session', () => store.get(id));
  await time('progress save (get+save+event)', async (round) => {
    const current = await store.get(id);
    if (!current) throw new Error('Missing session.');
    current.revision += 1;
    current.orchestration = {
      reservedTokens: round,
      estimatedCostUsd: 0,
      reportedInputTokens: 0,
      reportedOutputTokens: 0,
      usageComplete: true,
      costComplete: true,
      agents: (current.plan?.agents ?? []).map((route) => ({
        id: route.id,
        status: 'running' as const,
        attempts: 1,
        findings: [
          {
            file: 'src/module-0.ts',
            line: 1,
            side: 'new' as const,
            severity: 'low' as const,
            title: 'Synthetic finding',
            explanation: 'Synthetic finding.',
            evidence: 'export const revision = 2;',
            recommendation: 'None.',
          },
        ],
      })),
    };
    await store.save(current);
    await store.progress?.(id, runId, 'Agents queued');
  });
  await time('list runs', () => store.runs(id));
} finally {
  await rm(fixture.root, { recursive: true, force: true });
}
