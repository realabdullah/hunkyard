const launchParams = new URLSearchParams(window.location.hash.slice(1));
// Tab-scoped so a reload stays connected; closing the tab forgets it.
const tokenKey = 'hunkyard.token';
const stored = () => {
  try {
    return sessionStorage.getItem(tokenKey) ?? '';
  } catch {
    return '';
  }
};
const store = (value: string) => {
  try {
    if (value) sessionStorage.setItem(tokenKey, value);
    else sessionStorage.removeItem(tokenKey);
  } catch {
    // Storage blocked: the token still works for this page load.
  }
};
let token = launchParams.get('token') ?? stored();
store(token);
/** Session the CLI asked to open on first load (`hunkyard review --walkthrough`). */
export const launchSession = /^[0-9a-f-]{36}$/i.test(launchParams.get('session') ?? '')
  ? launchParams.get('session')
  : null;
/** PR link the launcher asked to review (`hunkyard` started outside a repository). */
export const launchPullRequest =
  /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/\d+\/?$/.test(
    launchParams.get('pr') ?? '',
  )
    ? launchParams.get('pr')
    : null;
if (window.location.hash) window.history.replaceState(null, '', window.location.pathname);
export const hasToken = () => Boolean(token);
export const setToken = (value: string) => {
  token = value.trim();
  store(token);
};
/** Fired when the server rejects the token, e.g. after it restarted with a new one. */
export const unauthorizedEvent = 'hunkyard:unauthorized';
const rejected = (response: Response) => {
  if (response.status !== 401) return;
  setToken('');
  window.dispatchEvent(new Event(unauthorizedEvent));
};
export const eventStream = (path: string, signal: AbortSignal, init?: RequestInit) => {
  if (!token)
    return Promise.reject(new Error('Connect to the local workspace to receive progress'));
  return fetch(`/api/v1${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      'x-hunkyard-csrf': '1',
      ...(init?.body ? { 'content-type': 'application/json' } : {}),
    },
    signal,
  }).then((response) => {
    rejected(response);
    return response;
  });
};

/** Splits a server-sent event body into `{ event, data }` frames; comments are skipped. */
export async function* sseFrames(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) return;
      buffer += decoder.decode(chunk.value, { stream: true });
      if (buffer.length > 1_000_000) throw new Error('Server event too large');
      let boundary = buffer.match(/\r?\n\r?\n/);
      while (boundary?.index !== undefined) {
        const lines = buffer.slice(0, boundary.index).split(/\r?\n/);
        buffer = buffer.slice(boundary.index + boundary[0].length);
        const data = lines
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trimStart())
          .join('\n');
        const event = lines
          .find((line) => line.startsWith('event:'))
          ?.slice(6)
          .trim();
        if (data) yield { event: event ?? 'message', data };
        boundary = buffer.match(/\r?\n\r?\n/);
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export const api = async <T>(path: string, init?: RequestInit): Promise<T> => {
  const response = await fetch(`/api/v1${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      'x-hunkyard-csrf': '1',
      'content-type': 'application/json',
      ...init?.headers,
    },
  });
  rejected(response);
  const data: unknown = await response.json();
  if (!response.ok) {
    const problem = data as { title?: string; error?: string };
    throw new Error(problem.title ?? problem.error ?? 'Request failed');
  }
  return data as T;
};
