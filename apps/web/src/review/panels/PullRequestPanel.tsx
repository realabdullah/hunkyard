import type { PullRequestContext } from '@hunkyard/domain';
import { useMemo, useState } from 'react';
import { api } from '../../api';
import { useStoredState } from '../../lib/hooks';
import { ago, isLive, shortSha } from '../../lib/meta';
import { useWorkspace } from '../../lib/workspace';
import { Icon } from '../../ui/Icon';
import { Avatar, Button, Pill, Segmented, Switch } from '../../ui/primitives';
import { Collapsible, RemoteMarkdown } from '../../ui/RemoteMarkdown';
import { useReview } from '../context';
import { PullRequestPublish } from './PullRequestPublish';

type Tab = 'overview' | 'discussion' | 'checks' | 'post';
type Comment = PullRequestContext['comments'][number];
type Check = PullRequestContext['checks'][number];
type Who = 'all' | 'people' | 'bots';

const isBot = (author: string) => /\[bot\]$|bot$/i.test(author);
const reviewState: Record<string, { label: string; tint: 'green' | 'red' | 'gray' }> = {
  APPROVED: { label: 'Approved', tint: 'green' },
  CHANGES_REQUESTED: { label: 'Changes requested', tint: 'red' },
  COMMENTED: { label: 'Commented', tint: 'gray' },
  DISMISSED: { label: 'Dismissed', tint: 'gray' },
};
const checkTone = (check: Check) =>
  check.conclusion === 'success' || check.conclusion === 'neutral' || check.conclusion === 'skipped'
    ? 'pass'
    : check.conclusion === 'failure' ||
        check.conclusion === 'timed_out' ||
        check.conclusion === 'cancelled' ||
        check.conclusion === 'action_required'
      ? 'fail'
      : 'pending';

export const PullRequestPanel = () => {
  const { session, latest, historical } = useReview();
  const [consent, setConsent] = useState(false);
  const [tab, setTab] = useStoredState<Tab>('hunkyard.prTab', 'overview');
  const pr = session.snapshot.pullRequest;
  const checks = useMemo(() => {
    const tones = (pr?.checks ?? []).map(checkTone);
    return {
      pass: tones.filter((tone) => tone === 'pass').length,
      fail: tones.filter((tone) => tone === 'fail').length,
      pending: tones.filter((tone) => tone === 'pending').length,
    };
  }, [pr?.checks]);
  if (!pr) return null;
  const headChanged = pr.headSha !== latest.snapshot.pullRequest?.headSha;
  const canPost = !historical && session.status === 'completed';
  const current: Tab = tab === 'post' && !canPost ? 'overview' : tab;
  const reviews = pr.comments.filter((entry) => entry.kind === 'review' && entry.state);
  const latestVerdicts = [
    ...new Map(reviews.map((entry) => [entry.author, entry.state ?? ''])).values(),
  ];
  return (
    <div className="pr-panel">
      <header className="pr-head">
        <a href={pr.url} target="_blank" rel="noreferrer" className="pr-link">
          <Icon name="github" size={14} />
          <span className="pr-repo">{pr.repository}</span>
          <span className="pr-number">#{pr.number}</span>
          <Icon name="arrowRight" size={12} />
        </a>
        <h2>{pr.title}</h2>
        <div className="pr-meta">
          <Pill tint={pr.state === 'open' ? 'green' : 'gray'} dot>
            {pr.state === 'open' ? 'Open' : 'Closed'}
          </Pill>
          <span className="pr-shas" title={`${pr.headSha} into ${pr.baseSha}`}>
            <code>{shortSha(pr.headSha)}</code>
            <Icon name="arrowRight" size={12} />
            <code>{shortSha(pr.baseSha)}</code>
          </span>
        </div>
        <dl className="pr-stats">
          <div>
            <dt>Discussion</dt>
            <dd>{pr.comments.length}</dd>
          </div>
          <div>
            <dt>Approvals</dt>
            <dd>{latestVerdicts.filter((state) => state === 'APPROVED').length}</dd>
          </div>
          <div>
            <dt>Checks</dt>
            <dd>
              {pr.checks.length ? (
                <span className="pr-check-tally">
                  <span className="is-pass">{checks.pass}</span>
                  {checks.fail > 0 && <span className="is-fail">{checks.fail}</span>}
                  {checks.pending > 0 && <span className="is-pending">{checks.pending}</span>}
                </span>
              ) : (
                '—'
              )}
            </dd>
          </div>
        </dl>
      </header>

      <SyncBar consent={consent} setConsent={setConsent} fetchedAt={pr.fetchedAt} />
      {headChanged && (
        <p className="note is-warn">
          This run saw an older PR head, so inline comments may be outdated.
        </p>
      )}
      {pr.diagnostics.length > 0 && (
        <details className="pr-diagnostics">
          <summary>
            <Icon name="flag" size={12} /> {pr.diagnostics.length} capture note
            {pr.diagnostics.length === 1 ? '' : 's'}
          </summary>
          <ul>
            {pr.diagnostics.map((entry) => (
              <li key={entry}>{entry}</li>
            ))}
          </ul>
        </details>
      )}

      <div className="pr-tabs">
        <Segmented
          label="Pull request section"
          value={current}
          onChange={setTab}
          options={[
            { id: 'overview', label: 'Overview' },
            { id: 'discussion', label: `Discussion ${pr.comments.length}` },
            { id: 'checks', label: `Checks ${pr.checks.length}` },
            ...(canPost ? [{ id: 'post' as const, label: 'Post' }] : []),
          ]}
        />
      </div>

      {current === 'overview' &&
        (pr.body.trim() ? (
          <RemoteMarkdown text={pr.body} className="pr-body" />
        ) : (
          <p className="pr-empty">No description.</p>
        ))}
      {current === 'discussion' && <Discussion comments={pr.comments} headChanged={headChanged} />}
      {current === 'checks' && <Checks checks={pr.checks} />}
      {current === 'post' && <PullRequestPublish consent={consent} />}
    </div>
  );
};

const SyncBar = ({
  consent,
  setConsent,
  fetchedAt,
}: {
  consent: boolean;
  setConsent: (value: boolean) => void;
  fetchedAt: string;
}) => {
  const { session, latest, historical, refresh } = useReview();
  const { act, busy } = useWorkspace();
  return (
    <section className="pr-sync" aria-label="GitHub sync">
      <p>
        <strong>Saved copy</strong> from{' '}
        <time dateTime={fetchedAt} title={new Date(fetchedAt).toLocaleString()}>
          {ago(fetchedAt)}
        </time>
        . Refresh to pull remote changes; required checks and reviews still happen on GitHub.
      </p>
      <div className="pr-sync-actions">
        <Switch
          checked={consent}
          disabled={busy || historical}
          onChange={setConsent}
          label="Allow GitHub requests"
        />
        <Button
          size="sm"
          icon="refresh"
          disabled={busy || !consent || historical || isLive(latest.status)}
          onClick={() =>
            void act(async () => {
              await api(`/sessions/${session.id}/github/refresh`, {
                method: 'POST',
                body: JSON.stringify({ revision: latest.revision, allowGitHub: true }),
              });
              await refresh();
            }, 'PR refreshed; reviewing the new snapshot')
          }
        >
          Refresh & review again
        </Button>
      </div>
    </section>
  );
};

const Discussion = ({ comments, headChanged }: { comments: Comment[]; headChanged: boolean }) => {
  const bots = comments.filter((entry) => isBot(entry.author)).length;
  const [who, setWho] = useStoredState<Who>('hunkyard.prWho', 'all');
  const shown = comments.filter((entry) =>
    who === 'all' ? true : who === 'bots' ? isBot(entry.author) : !isBot(entry.author),
  );
  if (!comments.length) return <p className="pr-empty">No comments on this PR yet.</p>;
  return (
    <div className="pr-discussion">
      {bots > 0 && bots < comments.length && (
        <Segmented
          label="Comment authors"
          value={who}
          onChange={setWho}
          options={[
            { id: 'all', label: `All ${comments.length}` },
            { id: 'people', label: `People ${comments.length - bots}` },
            { id: 'bots', label: `Bots ${bots}` },
          ]}
        />
      )}
      <ol className="pr-timeline">
        {shown.map((entry) => (
          <CommentItem
            key={`${entry.kind}:${entry.id}`}
            entry={entry}
            outdated={entry.outdated || (entry.kind === 'inline' && headChanged)}
          />
        ))}
      </ol>
    </div>
  );
};

const CommentItem = ({ entry, outdated }: { entry: Comment; outdated: boolean }) => {
  const bot = isBot(entry.author);
  const verdict = entry.state ? reviewState[entry.state] : undefined;
  const name = entry.author.replace(/\[bot\]$/i, '');
  return (
    <li className={`pr-comment ${bot ? 'is-bot' : ''}`}>
      <Avatar tint="gray" glyph={name.slice(0, 1).toUpperCase()} size={24} />
      <div className="pr-comment-main">
        <div className="pr-comment-head">
          <strong>{name}</strong>
          {bot && <span className="pr-tag">bot</span>}
          <span className="pr-kind">
            {entry.kind === 'inline'
              ? 'on code'
              : entry.kind === 'review'
                ? 'reviewed'
                : 'commented'}
          </span>
          {verdict && entry.state !== 'COMMENTED' && (
            <Pill tint={verdict.tint}>{verdict.label}</Pill>
          )}
          {outdated && <Pill tint="gray">Outdated</Pill>}
          <a
            className="pr-comment-link"
            href={entry.url}
            target="_blank"
            rel="noreferrer"
            aria-label={`Open ${name}’s comment on GitHub`}
          >
            <Icon name="github" size={12} />
          </a>
        </div>
        {entry.path && (
          <code className="pr-location" title={entry.path}>
            {entry.path}
            {entry.line ? `:${entry.line}` : ''}
            {entry.side === 'LEFT' ? ' (old)' : ''}
          </code>
        )}
        {entry.body.trim() ? (
          <Collapsible max={bot ? 160 : 320} label={bot ? 'Show bot report' : 'Show all'}>
            <RemoteMarkdown text={entry.body} />
          </Collapsible>
        ) : (
          <p className="pr-empty">No comment body.</p>
        )}
      </div>
    </li>
  );
};

const Checks = ({ checks }: { checks: Check[] }) => {
  if (!checks.length) return <p className="pr-empty">No checks reported.</p>;
  const order = { fail: 0, pending: 1, pass: 2 } as const;
  const sorted = [...checks].sort((a, b) => order[checkTone(a)] - order[checkTone(b)]);
  return (
    <ul className="pr-checks">
      {sorted.map((entry, index) => {
        const tone = checkTone(entry);
        return (
          <li key={`${entry.name}:${index}`} className={`is-${tone}`}>
            <span className="pr-check-icon" aria-hidden="true">
              <Icon
                name={tone === 'pass' ? 'check' : tone === 'fail' ? 'close' : 'pulse'}
                size={12}
              />
            </span>
            {entry.url ? (
              <a href={entry.url} target="_blank" rel="noreferrer">
                {entry.name}
              </a>
            ) : (
              <span>{entry.name}</span>
            )}
            <small>{(entry.conclusion ?? entry.state).replace(/_/g, ' ').toLowerCase()}</small>
          </li>
        );
      })}
    </ul>
  );
};
