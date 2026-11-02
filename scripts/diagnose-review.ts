import { randomUUID } from 'node:crypto';
import { lstat, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCorrectnessReviewer, createModelGateway } from '@hunkyard/agents';
import {
  loadAuthorizedProviderSecret,
  loadReviewOptions,
  loadTarget,
  resolvePolicy,
  scopedInstructions,
} from '@hunkyard/context';
import {
  assertCurrentAuthorization,
  type ReviewSession,
  redactSecrets,
  reviewRulePaths,
  validateTarget,
} from '@hunkyard/domain';
import { captureSnapshot } from '@hunkyard/git';
import { buildFrozenContext } from '../apps/server/src/context';
import { createReviewPlan, runReviewPlan } from '../packages/core/src/orchestration';

// Deliberately pinned to this checkout; no --repo option or other-repository access.
const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const execute = process.argv.includes('--run');
if (process.argv.slice(2).some((arg) => !['--run', '--dry-run'].includes(arg)))
  throw new Error('Usage: pnpm exec tsx scripts/diagnose-review.ts [--dry-run | --run]');
if (execute && process.argv.includes('--dry-run')) throw new Error('Choose --run or --dry-run.');

const target = await loadTarget(root);
const { workflow: _workflow, ...options } = await loadReviewOptions(root);
const plan = createReviewPlan(target, {
  ...options,
  profile: 'quick',
  verify: false,
  retries: 0,
});
const route = plan.agents[0];
if (!route || plan.agents.length !== 1) throw new Error('Expected one correctness reviewer.');
validateTarget(route.target);
const initialPolicy = await resolvePolicy(root);
const snapshot = await captureSnapshot(root, { kind: 'unstaged' }, initialPolicy.exclusions);
const policy = await resolvePolicy(root, reviewRulePaths(snapshot, snapshot.files));
const context = await buildFrozenContext(snapshot, policy, {
  ...route.target,
  maxReviewTokens: Math.min(route.target.maxReviewTokens ?? 400000, plan.maxTokens),
});
console.log(
  JSON.stringify({
    mode: execute ? 'live diagnostic' : 'dry run; no provider request',
    repository: root,
    scope: snapshot.scope,
    files: context.files.length,
    omitted: context.omissions?.length ?? 0,
    provider: route.target.provider,
    endpoint: route.target.endpoint,
    model: route.target.model,
    maxRequests: 2,
    maxTokens: plan.maxTokens,
    maxCostUsd: plan.options.maxCostUsd ?? null,
  }),
);
if (!execute) process.exit(0);
if (!context.files.length) throw new Error('No changed files fit the diagnostic review.');

const directory = join(root, '.hunkyard', 'diagnostics');
for (const path of [join(root, '.hunkyard'), directory]) {
  await mkdir(path, { recursive: true, mode: 0o700 });
  const stat = await lstat(path);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Unsafe diagnostic directory.');
}
const resolveSecret = (configured: typeof target) => loadAuthorizedProviderSecret(root, configured);
const gateway = createModelGateway(undefined, resolveSecret);
const responses: unknown[] = [];
const agent = createCorrectnessReviewer(async (_url, body, signal) => {
  const response = await gateway.request(
    route.target,
    route.target.provider === 'ollama' ? '/api/chat' : '/v1/chat/completions',
    body,
    signal,
  );
  responses.push(response);
  return response;
}, resolveSecret);
const session: ReviewSession & { plan: typeof plan } = {
  version: 2,
  id: randomUUID(),
  revision: 0,
  status: 'running',
  createdAt: new Date().toISOString(),
  snapshot,
  target,
  plan,
  policy,
  context,
  instructions: scopedInstructions(policy, reviewRulePaths(snapshot, context.files)),
  findings: [],
};
let failure: string | undefined;
try {
  const findings = await runReviewPlan({
    session,
    agent,
    instructions: session.instructions,
    signal: new AbortController().signal,
    authorize: async (configured) => assertCurrentAuthorization(configured, await loadTarget(root)),
    changed: async () => {},
  });
  console.log(`Review completed with ${findings.length} validated findings.`);
} catch (error) {
  failure = error instanceof Error ? error.message : 'Review failed.';
  process.exitCode = 1;
} finally {
  const path = join(directory, `citation-${session.id}.json`);
  const trace = JSON.parse(
    JSON.stringify({
      error: failure ?? null,
      snapshot: {
        ...snapshot,
        sources: snapshot.sources.map(({ oid, text }) => ({ oid, text })),
      },
      shownFiles: context.files,
      responses,
    }),
    (_key, value: unknown) => (typeof value === 'string' ? redactSecrets(value) : value),
  );
  await writeFile(path, JSON.stringify(trace, null, 2), { mode: 0o600, flag: 'wx' });
  console.log(`Private redacted diagnostic saved: ${path}`);
  if (failure) console.error(redactSecrets(failure));
}
