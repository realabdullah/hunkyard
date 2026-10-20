import type { Interaction, Publication } from '@hunkyard/domain';
import { useState } from 'react';
import { api } from '../../api';
import { runIdOf, severityMeta, statusMeta } from '../../lib/meta';
import { useWorkspace } from '../../lib/workspace';
import { Button, Pill } from '../../ui/primitives';
import { useReview } from '../context';

/** Picks findings, previews the exact timeline comment, and publishes it only on confirmation. */
export const PullRequestPublish = ({ consent }: { consent: boolean }) => {
  const { session, interaction, status, refresh } = useReview();
  const { act, busy } = useWorkspace();
  const [selected, setSelected] = useState<string[]>([]);
  const [preview, setPreview] = useState<Publication | null>(null);
  const revision = async () =>
    (await api<Interaction>(`/sessions/${session.id}/interaction`)).revision;
  const publishable = session.findings.filter(
    (finding) => !['fixed', 'dismissed', 'stale'].includes(status(finding)),
  );
  const published = interaction?.publications.filter((entry) => entry.runId === runIdOf(session));
  return (
    <section className="publish">
      <p className="muted small">
        Pick findings to post as one timeline comment with exact source links. You’ll see the exact
        text first. No approval or inline review is submitted.
      </p>
      {publishable.length === 0 && <p className="pr-empty">No open findings to post.</p>}
      {publishable.length > 0 && (
        <div className="pr-pick">
          {publishable.map((finding) => (
            <label key={finding.id} className="check-row">
              <input
                type="checkbox"
                checked={selected.includes(finding.id)}
                disabled={busy}
                onChange={(event) => {
                  setPreview(null);
                  setSelected(
                    event.target.checked
                      ? [...selected, finding.id]
                      : selected.filter((id) => id !== finding.id),
                  );
                }}
              />
              <Pill tint={severityMeta[finding.severity].tint} dot>
                {severityMeta[finding.severity].label}
              </Pill>
              <span>{finding.title}</span>
              <small>{statusMeta[status(finding)].label}</small>
            </label>
          ))}
        </div>
      )}
      <Button
        size="sm"
        disabled={busy || !selected.length}
        onClick={() =>
          void act(async () => {
            setPreview(
              await api<Publication>(`/sessions/${session.id}/github/previews`, {
                method: 'POST',
                body: JSON.stringify({
                  revision: await revision(),
                  runId: session.runId,
                  findingIds: selected,
                }),
              }),
            );
            await refresh();
          })
        }
      >
        Preview comment{selected.length ? ` · ${selected.length}` : ''}
      </Button>
      {preview && (
        <div className="confirm-box">
          <p className="small">
            Comment to{' '}
            <strong>
              {preview.repository} #{preview.number}
            </strong>{' '}
            · {preview.status}
          </p>
          <pre className="block">{preview.body}</pre>
          {preview.url ? (
            <a href={preview.url} target="_blank" rel="noreferrer">
              Open published comment ↗
            </a>
          ) : (
            <Button
              variant="primary"
              size="sm"
              disabled={busy || !consent}
              onClick={() =>
                void act(async () => {
                  try {
                    await api<Publication>(
                      `/sessions/${session.id}/github/publications/${preview.id}`,
                      {
                        method: 'POST',
                        body: JSON.stringify({
                          revision: await revision(),
                          confirm: true,
                          allowGitHub: true,
                        }),
                      },
                    );
                  } finally {
                    const saved = await api<Interaction>(`/sessions/${session.id}/interaction`);
                    setPreview(
                      saved.publications.find((entry) => entry.id === preview.id) ?? preview,
                    );
                    await refresh();
                  }
                })
              }
            >
              {preview.status === 'preview'
                ? 'Publish this exact comment'
                : 'Check for publication receipt'}
            </Button>
          )}
          {!consent && <p className="muted small">Turn on “Allow GitHub requests” to publish.</p>}
        </div>
      )}
      {published?.map((entry) => (
        <p key={entry.id} className="small">
          <Pill tint={entry.status === 'published' ? 'green' : 'gray'}>{entry.status}</Pill>{' '}
          {entry.url ? (
            <a href={entry.url} target="_blank" rel="noreferrer">
              Open comment ↗
            </a>
          ) : (
            <button type="button" className="link" onClick={() => setPreview(entry)}>
              Reopen preview
            </button>
          )}
        </p>
      ))}
    </section>
  );
};
