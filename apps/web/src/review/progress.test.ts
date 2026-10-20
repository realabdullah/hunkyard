import type { DomainEvent } from '@hunkyard/domain';
import { expect, test } from 'vitest';
import { deriveProgress, omittedGroups } from './progress';

const SESSION = '388c17dd-88bc-4033-b0ec-cb09a4f8ed9c';
const FIRST = '5f8496af-76f1-4417-8309-d00754695217';
const SECOND = '2da2408a-99e7-4ba9-9c90-2a4d5c6ef3de';
let cursor = 0;
const event = (
  runId: string,
  type: DomainEvent['type'],
  message?: string,
  second = cursor,
): DomainEvent => ({
  version: 1,
  id: crypto.randomUUID(),
  sessionId: SESSION,
  runId,
  cursor: ++cursor,
  type,
  createdAt: new Date(Date.UTC(2026, 9, 20, 12, 0, second)).toISOString(),
  data: message ? { message } : {},
});
const phaseStates = (events: DomainEvent[]) =>
  Object.fromEntries(deriveProgress(events, ['correctness']).phases.map((p) => [p.id, p.state]));

test('a run waiting on the model shows the crew phase active and the reviewer waiting', () => {
  const events = [
    event(FIRST, 'session.created'),
    event(FIRST, 'snapshot.captured'),
    event(FIRST, 'context.resolved'),
    event(FIRST, 'run.queued'),
    event(FIRST, 'run.started'),
    event(FIRST, 'agent.progress', 'Agents queued'),
    event(FIRST, 'agent.progress', 'correctness: started'),
    event(FIRST, 'agent.progress', 'correctness: request (attempt 1)'),
  ];
  const progress = deriveProgress(events, ['correctness', 'security']);
  expect(progress.outcome).toBe('running');
  expect(phaseStates(events)).toEqual({
    frozen: 'done',
    context: 'done',
    queue: 'done',
    crew: 'active',
    result: 'pending',
  });
  expect(progress.agents).toEqual([
    { id: 'correctness', stage: 'waiting', attempt: 1, since: events[7]?.createdAt },
    { id: 'security', stage: 'queued', attempt: 0 },
  ]);
});

test('only the latest run counts, and a same-snapshot rerun without capture events still advances', () => {
  const events = [
    event(FIRST, 'run.queued'),
    event(FIRST, 'run.started'),
    event(FIRST, 'agent.progress', 'correctness: failed'),
    event(FIRST, 'run.failed'),
    event(SECOND, 'run.queued'),
  ];
  const progress = deriveProgress(events, ['correctness']);
  expect(progress.runId).toBe(SECOND);
  expect(progress.agents[0]?.stage).toBe('queued');
  expect(phaseStates(events)).toEqual({
    frozen: 'done',
    context: 'done',
    queue: 'active',
    crew: 'pending',
    result: 'pending',
  });
});

test('a failed run marks the phase it died in, and unrecognised reviewer text is ignored', () => {
  const events = [
    event(FIRST, 'snapshot.captured'),
    event(FIRST, 'context.resolved'),
    event(FIRST, 'run.queued'),
    event(FIRST, 'run.started'),
    event(FIRST, 'agent.progress', 'correctness: started'),
    event(FIRST, 'agent.progress', 'Review in progress'),
    event(FIRST, 'agent.progress', 'intruder: completed'),
    event(FIRST, 'agent.progress', 'correctness: failed'),
    event(FIRST, 'run.failed'),
  ];
  const progress = deriveProgress(events);
  expect(progress.outcome).toBe('failed');
  expect(progress.endedAt).toBe(events[8]?.createdAt);
  expect(progress.agents.map((agent) => [agent.id, agent.stage])).toEqual([
    ['correctness', 'failed'],
  ]);
  expect(phaseStates(events)).toMatchObject({ queue: 'done', crew: 'failed', result: 'failed' });
});

test('omitted files group by reason so only token-budget omissions point at the budget', () => {
  const groups = omittedGroups(
    ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.png', 'f.ts'],
    ['f.ts'],
    [
      { path: 'a.ts', reason: 'Diff budget (350 KB/snapshot)' },
      { path: 'b.ts', reason: 'Source retention budget (1 MB/file, 8 MiB/snapshot)' },
      { path: 'c.ts', reason: 'Reviewer input budget: whole file diff omitted' },
      // A later context reason for the same path doesn't recount it.
      { path: 'a.ts', reason: 'Reviewer input budget: whole file diff omitted' },
      { path: 'e.png', reason: 'Binary source; no text review' },
      // Context excerpt trimming on a kept file isn't a file omission.
      { path: 'f.ts', reason: 'Surrounding/symbol/test context budget' },
    ],
  );
  expect(groups).toEqual([
    { kind: 'budget', count: 1 },
    { kind: 'snapshot', count: 2 },
    { kind: 'other', count: 2 },
  ]);
});
