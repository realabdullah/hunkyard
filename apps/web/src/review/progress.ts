import type { AgentId, DomainEvent } from '@hunkyard/domain';

export type AgentStage =
  | 'queued'
  | 'preparing'
  | 'waiting'
  | 'validating'
  | 'repairing'
  | 'retrying'
  | 'completed'
  | 'failed'
  | 'cancelled';
export type AgentProgress = { id: AgentId; stage: AgentStage; attempt: number; since?: string };
export type PhaseId = 'frozen' | 'context' | 'queue' | 'crew' | 'result';
export type PhaseState = 'pending' | 'active' | 'done' | 'failed';
export type RunOutcome = 'running' | 'completed' | 'failed' | 'cancelled';
export type RunProgress = {
  runId: string | undefined;
  outcome: RunOutcome;
  startedAt: string | undefined;
  endedAt: string | undefined;
  phases: { id: PhaseId; state: PhaseState; at: string | undefined }[];
  agents: AgentProgress[];
};

export const stageText: Record<AgentStage, string> = {
  queued: 'Waiting its turn',
  preparing: 'Building the prompt',
  waiting: 'Waiting for the model',
  validating: 'Checking findings against the diff',
  repairing: 'Asking for a valid response',
  retrying: 'Retrying after a provider error',
  completed: 'Done',
  failed: 'Failed',
  cancelled: 'Stopped',
};

const agentIds = new Set<string>([
  'correctness',
  'security',
  'frontend',
  'architecture',
  'testing',
  'verifier',
]);
const agentMessage =
  /^(\w+): (started|completed|failed|cancelled|retry|(request|response|repair) \(attempt (\d+)\))$/;
const stageOf: Record<string, AgentStage> = {
  started: 'preparing',
  request: 'waiting',
  response: 'validating',
  repair: 'repairing',
  retry: 'retrying',
  completed: 'completed',
  failed: 'failed',
  cancelled: 'cancelled',
};
const milestones: [PhaseId, DomainEvent['type'][]][] = [
  ['frozen', ['session.created', 'snapshot.captured']],
  ['context', ['context.resolved']],
  ['queue', ['run.queued']],
  ['crew', ['run.started', 'agent.started', 'agent.progress']],
  ['result', ['run.completed', 'run.failed', 'run.cancelled']],
];

/**
 * Folds the durable event stream of the latest run into phase and per-reviewer state. Reviewer
 * messages are bounded server-side; anything unrecognised is ignored rather than displayed.
 */
export const deriveProgress = (events: DomainEvent[], planned: AgentId[] = []): RunProgress => {
  const runId = [...events].reverse().find((event) => event.runId)?.runId;
  const run = events.filter((event) => event.runId === runId);
  const agents = new Map<AgentId, AgentProgress>(
    planned.map((id) => [id, { id, stage: 'queued', attempt: 0 }]),
  );
  for (const event of run) {
    if (event.type !== 'agent.progress' || typeof event.data.message !== 'string') continue;
    const match = agentMessage.exec(event.data.message);
    const id = match?.[1];
    if (!match || !id || !agentIds.has(id)) continue;
    const verb = match[3] ?? match[2] ?? '';
    const previous = agents.get(id as AgentId);
    agents.set(id as AgentId, {
      id: id as AgentId,
      stage: stageOf[verb] ?? previous?.stage ?? 'queued',
      attempt: match[4] ? Number(match[4]) : (previous?.attempt ?? 0),
      since: event.createdAt,
    });
  }
  const end = run.find((event) => milestones[4]?.[1].includes(event.type));
  const outcome: RunOutcome =
    end?.type === 'run.completed'
      ? 'completed'
      : end?.type === 'run.failed'
        ? 'failed'
        : end?.type === 'run.cancelled'
          ? 'cancelled'
          : 'running';
  const reached = milestones.map(
    ([, types]) => run.find((event) => types.includes(event.type))?.createdAt,
  );
  // Frozen and context finish when reached; queue and crew finish once a later milestone lands,
  // so a later milestone implies the earlier ones (a rerun of the same snapshot skips capture).
  // A failed or cancelled end finishes nothing: the phase it interrupted is the one that failed.
  const finished = (index: number) =>
    reached.slice(index + 1, outcome === 'completed' ? 5 : 4).some(Boolean) ||
    (index < 2 && Boolean(reached[index]));
  const current = milestones.findIndex((_, index) => index < 4 && !finished(index));
  const phases = milestones.map(([id], index) => {
    const at = reached[index];
    if (outcome === 'completed') return { id, state: 'done' as const, at };
    if (id === 'result')
      return { id, state: outcome === 'running' ? ('pending' as const) : ('failed' as const), at };
    const state: PhaseState =
      current === -1 || index < current
        ? 'done'
        : index > current
          ? 'pending'
          : outcome === 'running'
            ? 'active'
            : 'failed';
    return { id, state, at };
  });
  return {
    runId,
    outcome,
    startedAt: run[0]?.createdAt,
    endedAt: end?.createdAt,
    phases,
    agents: [...agents.values()],
  };
};

/** `m:ss` (or `h:mm:ss`) between two instants, for live timers. */
export const elapsed = (from: string | undefined, to: number) => {
  if (!from) return '0:00';
  const total = Math.max(0, Math.floor((to - new Date(from).getTime()) / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, '0');
  return hours
    ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`
    : `${minutes}:${seconds}`;
};

export type OmissionKind = 'budget' | 'snapshot' | 'other';
export type OmissionGroup = { kind: OmissionKind; count: number };

/**
 * Only the reviewer token budget is tunable from settings; snapshot capture limits are fixed, so
 * their files can only come back by reviewing fewer paths.
 */
export const omissionKind = (reason: string): OmissionKind =>
  /^Reviewer input budget/.test(reason)
    ? 'budget'
    : /^(Diff budget|Source retention budget)/.test(reason)
      ? 'snapshot'
      : 'other';

/** Counts changed files left out of review, by the first recorded reason for each path. */
export const omittedGroups = (
  files: string[],
  kept: string[],
  omissions: { path: string; reason: string }[],
): OmissionGroup[] => {
  const included = new Set(kept);
  const reasons = new Map<string, string>();
  for (const entry of omissions)
    if (!reasons.has(entry.path)) reasons.set(entry.path, entry.reason);
  const counts = new Map<OmissionKind, number>();
  for (const path of new Set(files)) {
    if (included.has(path)) continue;
    const reason = reasons.get(path);
    const kind = reason ? omissionKind(reason) : 'other';
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  return (['budget', 'snapshot', 'other'] as const)
    .filter((kind) => counts.has(kind))
    .map((kind) => ({ kind, count: counts.get(kind) ?? 0 }));
};
