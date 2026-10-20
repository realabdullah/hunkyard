import type { DomainEvent, ReviewSession } from '@hunkyard/domain';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { agentMeta, providerMeta } from '../lib/meta';
import { Icon } from '../ui/Icon';
import { Avatar } from '../ui/primitives';
import {
  type AgentProgress,
  deriveProgress,
  elapsed,
  type OmissionKind,
  omittedGroups,
  type PhaseId,
  stageText,
} from './progress';

const phaseLabel: Record<PhaseId, string> = {
  frozen: 'Frozen',
  context: 'Context',
  queue: 'Queue',
  crew: 'Review',
  result: 'Result',
};
const count = (value: number) => new Intl.NumberFormat().format(value);
const compact = (value: number) =>
  new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(value);

/** Why files were left out; only the token budget can be raised from settings. */
const omissionText = (kind: OmissionKind, files: number) => {
  const one = files === 1;
  const noun = `${count(files)} ${one ? 'file' : 'files'}`;
  if (kind === 'budget') return `${noun} didn’t fit the token budget and won’t be reviewed`;
  if (kind === 'snapshot')
    return `${noun} ${one ? 'exceeds' : 'exceed'} the snapshot size limit and won’t be reviewed. Review fewer paths to include ${one ? 'it' : 'them'}.`;
  return `${noun} skipped: excluded, binary or not readable text`;
};

/** Errors the user can fix from Models & privacy: budgets, context hints and timeouts. */
const fixable = (error: string) => /budget|token|context.window|timed out/i.test(error);

/** Ticks once a second while `on`, so timers move without refetching anything. */
const useNow = (on: boolean) => {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [on]);
  return now;
};

/**
 * Live account of a review run, folded from the event stream. It needs no session to start
 * rendering, so it can stand in while a large frozen snapshot is still loading.
 */
export const RunProgress = ({
  events,
  session,
  actions,
  onSettings,
}: {
  events: DomainEvent[];
  session: ReviewSession | null;
  actions?: ReactNode;
  onSettings?: () => void;
}) => {
  const planned = useMemo(
    () => session?.plan?.agents.map((route) => route.id) ?? [],
    [session?.plan],
  );
  const progress = useMemo(() => deriveProgress(events, planned), [events, planned]);
  // The session is authoritative once it has settled, even if its final event hasn't arrived.
  const outcome =
    session && session.status !== 'queued' && session.status !== 'running'
      ? session.status
      : progress.outcome;
  const live = outcome === 'running';
  const now = useNow(live);
  // A finished run folds to one line so it doesn't crowd the board; live runs start open.
  const [open, setOpen] = useState<boolean | null>(null);
  const expanded = open ?? live;
  const total = session?.snapshot.files.length;
  const kept = session?.context?.files.length;
  const left = total !== undefined && kept !== undefined ? total - kept : 0;
  const omitted = useMemo(
    () =>
      session?.context
        ? omittedGroups(session.snapshot.files, session.context.files, [
            ...(session.snapshot.omissions ?? []),
            ...(session.context.omissions ?? []),
          ])
        : [],
    [session?.snapshot, session?.context],
  );
  const orchestration = session?.orchestration;
  // A single failing reviewer already shows its error on its row; don't repeat it below.
  const agentErrorShown = Boolean(
    orchestration?.agents.some(
      (entry) => entry.error && session?.error === `${entry.id}: ${entry.error}`,
    ),
  );
  const budget = session?.plan?.maxTokens;
  const title =
    outcome === 'completed'
      ? 'Review complete'
      : outcome === 'failed'
        ? 'Review failed'
        : outcome === 'cancelled'
          ? 'Review cancelled'
          : progress.phases.find((phase) => phase.id === 'queue')?.state === 'active'
            ? 'Queued'
            : 'Reviewing';
  const failedAgent = orchestration?.agents.find((entry) => entry.error);
  const summary =
    outcome === 'failed'
      ? (failedAgent?.error ?? session?.error)
      : left > 0
        ? `${count(left)} of ${count(total ?? 0)} files not reviewed`
        : undefined;
  const detail: Partial<Record<PhaseId, string | undefined>> = {
    frozen: total !== undefined ? `${count(total)} files` : undefined,
    context:
      total !== undefined && kept !== undefined
        ? left > 0
          ? `${count(kept)} of ${count(total)} included`
          : 'Every file fits'
        : undefined,
    crew: planned.length
      ? `${planned.length} reviewer${planned.length === 1 ? '' : 's'}`
      : undefined,
    result:
      outcome === 'completed' && session
        ? `${session.findings.length} finding${session.findings.length === 1 ? '' : 's'}`
        : undefined,
  };
  return (
    <section
      className={`run-progress is-${outcome}`}
      aria-live="polite"
      aria-label="Review progress"
    >
      <header className="rp-head">
        <span className="rp-status">
          {live ? <span className="loader small" /> : <StatusGlyph outcome={outcome} />}
          <strong>{title}</strong>
          <span className="rp-clock" title="Time since the run started">
            {elapsed(progress.startedAt, live ? now : new Date(progress.endedAt ?? now).getTime())}
          </span>
        </span>
        {session && (
          <span className="rp-target">
            <Icon
              name={providerMeta[session.target.provider].hosted ? 'cloud' : 'lock'}
              size={12}
            />
            {providerMeta[session.target.provider].name} · {session.target.model}
          </span>
        )}
        {!expanded && summary && <span className="rp-summary">{summary}</span>}
        <span className="rp-actions">
          {actions}
          <button
            type="button"
            className="icon-btn"
            aria-expanded={expanded}
            aria-label={expanded ? 'Collapse progress' : 'Expand progress'}
            onClick={() => setOpen(!expanded)}
          >
            <Icon name={expanded ? 'chevronDown' : 'chevronRight'} size={14} />
          </button>
        </span>
      </header>

      {expanded && (
        <>
          <ol className="rp-phases">
            {progress.phases.map((phase) => (
              <li key={phase.id} className={`rp-phase is-${phase.state}`}>
                <span className="rp-node" aria-hidden="true">
                  {phase.state === 'done' ? (
                    <Icon name="check" size={12} />
                  ) : phase.state === 'failed' ? (
                    <Icon name="close" size={12} />
                  ) : null}
                </span>
                <span className="rp-label">
                  {phaseLabel[phase.id]}
                  <small>{detail[phase.id] ?? ' '}</small>
                </span>
              </li>
            ))}
          </ol>

          {progress.agents.length > 0 && (
            <ul className="rp-agents">
              {progress.agents.map((agent) => (
                <AgentRow
                  key={agent.id}
                  agent={agent}
                  now={now}
                  live={live}
                  timeoutMs={session?.target.timeoutMs}
                  model={session?.plan?.agents.find((route) => route.id === agent.id)?.target.model}
                  findings={
                    orchestration?.agents.find((entry) => entry.id === agent.id)?.findings.length
                  }
                  error={orchestration?.agents.find((entry) => entry.id === agent.id)?.error}
                  onSettings={onSettings}
                />
              ))}
            </ul>
          )}

          {(left > 0 || (orchestration && budget)) && (
            <footer className="rp-foot">
              {orchestration && budget ? (
                <span
                  className="rp-budget"
                  title="Tokens reserved for model requests out of the run budget"
                >
                  <span className="rp-meter" aria-hidden="true">
                    <i
                      style={{
                        width: `${Math.min(100, (orchestration.reservedTokens / budget) * 100)}%`,
                      }}
                    />
                  </span>
                  {compact(orchestration.reservedTokens)} of {compact(budget)} tokens reserved
                </span>
              ) : (
                <span />
              )}
              {left > 0 && (
                <span className="rp-omissions">
                  {omitted.map((group) => (
                    <span key={group.kind} className="rp-omitted">
                      <Icon name="flag" size={12} />
                      {omissionText(group.kind, group.count)}
                      {group.kind === 'budget' && onSettings && (
                        <button type="button" className="link" onClick={onSettings}>
                          Adjust budget
                        </button>
                      )}
                    </span>
                  ))}
                </span>
              )}
            </footer>
          )}

          {outcome === 'failed' && session?.error && !agentErrorShown && (
            <p className="rp-error" role="alert">
              {session.error}
              {fixable(session.error) && onSettings && (
                <button type="button" className="link" onClick={onSettings}>
                  Open Models & privacy
                </button>
              )}
            </p>
          )}
        </>
      )}
    </section>
  );
};

const StatusGlyph = ({ outcome }: { outcome: string }) => (
  <span className={`rp-glyph is-${outcome}`} aria-hidden="true">
    <Icon name={outcome === 'completed' ? 'check' : 'close'} size={12} />
  </span>
);

const AgentRow = ({
  agent,
  now,
  live,
  timeoutMs,
  model,
  findings,
  error,
  onSettings,
}: {
  agent: AgentProgress;
  now: number;
  live: boolean;
  timeoutMs: number | undefined;
  model: string | undefined;
  findings: number | undefined;
  error: string | undefined;
  onSettings: (() => void) | undefined;
}) => {
  const meta = agentMeta[agent.id];
  const busy = live && !['queued', 'completed', 'failed', 'cancelled'].includes(agent.stage);
  const waitedMs = agent.since ? now - new Date(agent.since).getTime() : 0;
  const text =
    agent.stage === 'waiting' && model
      ? `Waiting for ${model}`
      : agent.stage === 'completed' && findings !== undefined
        ? `${findings} candidate finding${findings === 1 ? '' : 's'}`
        : stageText[agent.stage];
  return (
    <li className={`rp-agent is-${agent.stage}`}>
      <Avatar tint={meta.tint} glyph={meta.glyph} size={24} />
      <span className="rp-agent-text">
        <strong>{meta.name}</strong>
        <span>
          {text}
          {agent.attempt > 1 && ` · attempt ${agent.attempt}`}
        </span>
        {agent.stage === 'waiting' && live && waitedMs > 20_000 && timeoutMs && (
          <small>
            Large prompts can take a few minutes. Gives up after{' '}
            {elapsed(new Date(0).toISOString(), timeoutMs)}.
          </small>
        )}
        {agent.stage === 'failed' && error && (
          <small className="is-error">
            {error}
            {fixable(error) && onSettings && (
              <>
                {' '}
                <button type="button" className="link" onClick={onSettings}>
                  Open Models & privacy
                </button>
              </>
            )}
          </small>
        )}
      </span>
      {busy ? (
        <span className="rp-timer">{elapsed(agent.since, now)}</span>
      ) : agent.stage === 'completed' ? (
        <Icon name="check" size={14} />
      ) : null}
    </li>
  );
};
