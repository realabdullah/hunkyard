import { isAgentCliProvider, isHostedProvider, type Provider } from '@hunkyard/domain';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { providerMeta } from '../lib/meta';
import { Icon } from '../ui/Icon';
import { Field } from '../ui/primitives';

type Listing =
  | { state: 'loading' }
  | { state: 'ready'; models: string[] }
  | { state: 'error'; message: string };
const OTHER = '\u0000other';

/**
 * Model field: lists what the selected provider offers, with a free-form escape hatch. Listing
 * goes through the server, which holds local runtimes to loopback and asks a hosted provider
 * only once this repository has saved consent for it.
 */
export const ModelPicker = ({
  provider,
  endpoint,
  model,
  onChange,
}: {
  provider: Provider;
  endpoint: string;
  model: string;
  onChange: (model: string) => void;
}) => {
  const [listing, setListing] = useState<Listing>({ state: 'loading' });
  const [custom, setCustom] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const refresh = useCallback(() => setAttempt((value) => value + 1), []);
  useEffect(() => {
    let alive = true;
    setListing({ state: 'loading' });
    // Debounced so typing an endpoint doesn't fire a request per keystroke.
    const timer = setTimeout(() => {
      void api<{ models: string[] }>('/models/list', {
        method: 'POST',
        body: JSON.stringify({ provider, endpoint }),
      })
        .then(({ models }) => alive && setListing({ state: 'ready', models }))
        .catch(
          (error: unknown) =>
            alive &&
            setListing({
              state: 'error',
              message: error instanceof Error ? error.message : 'Could not list models',
            }),
        );
    }, 350);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [provider, endpoint, attempt]);
  const models = listing.state === 'ready' ? listing.models : [];
  const listed = models.includes(model);
  const freeForm =
    custom || listing.state === 'error' || (listing.state === 'ready' && !models.length);
  const name = providerMeta[provider].name;
  const kind = isAgentCliProvider(provider)
    ? 'cli'
    : isHostedProvider(provider)
      ? 'hosted'
      : 'local';
  const count = `${models.length} model${models.length === 1 ? '' : 's'}`;
  const readyHint = {
    local: `${count} served at this endpoint.`,
    hosted: `${count} available to your ${name} key.`,
    cli:
      provider === 'claude-code'
        ? 'Each alias picks the latest version of that model.'
        : `${count} offered by ${name}.`,
  }[kind];
  const hint =
    listing.state === 'loading'
      ? kind === 'local'
        ? 'Looking for installed models…'
        : `Loading ${name} models…`
      : listing.state === 'error'
        ? /unavailable/i.test(listing.message) && kind === 'local'
          ? 'Nothing answered at this endpoint. Start the runtime and refresh, or type a name.'
          : /consent|local-only/i.test(listing.message)
            ? `Save cloud consent for ${name} to see its models, or type a name.`
            : `Couldn’t list models: ${listing.message}`
        : models.length
          ? readyHint
          : 'No models listed yet. Type a name.';
  return (
    <Field
      label="Model"
      hint={
        <span className="model-hint">
          {hint}
          {listing.state !== 'loading' && (
            <button type="button" className="link" onClick={refresh}>
              <Icon name="refresh" size={12} /> Refresh
            </button>
          )}
          {freeForm && models.length > 0 && (
            <button type="button" className="link" onClick={() => setCustom(false)}>
              Pick from list
            </button>
          )}
        </span>
      }
    >
      {freeForm ? (
        <input
          value={model}
          placeholder="model name"
          spellCheck={false}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <select
          value={listed ? model : model ? `\u0000missing` : ''}
          disabled={listing.state === 'loading'}
          onChange={(event) => {
            if (event.target.value === OTHER) setCustom(true);
            else onChange(event.target.value);
          }}
        >
          {listing.state === 'loading' && <option value="">Loading models…</option>}
          {listing.state === 'ready' && !model && (
            <option value="" disabled>
              Choose a model
            </option>
          )}
          {listing.state === 'ready' && !listed && model && (
            <option value={'\u0000missing'} disabled>
              {model} (not listed)
            </option>
          )}
          {models.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
          {listing.state === 'ready' && <option value={OTHER}>Other…</option>}
        </select>
      )}
    </Field>
  );
};
