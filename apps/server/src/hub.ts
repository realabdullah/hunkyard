import { randomBytes, timingSafeEqual } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { basename, resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { listWorkspaces, recordWorkspace } from '@hunkyard/context';
import { HubOpenRequestSchema } from '@hunkyard/domain';
import { getRepoRoot, githubRepository } from '@hunkyard/git';
import { Hono } from 'hono';
import { problem } from './app';
import { hubScript, hubStyles } from './hub-page';
import { startServer } from './runtime';

const prLink = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/pull\/(\d+)\/?$/;
const freePort = () =>
  new Promise<number>((resolvePort, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      probe.close(() =>
        typeof address === 'object' && address
          ? resolvePort(address.port)
          : reject(new Error('No free port.')),
      );
    });
  });
const expand = (path: string) =>
  resolve(path === '~' || path.startsWith('~/') ? path.replace('~', homedir()) : path);
const repositoryOf = (root: string) => githubRepository(root).catch(() => undefined);

type Workspace = Awaited<ReturnType<typeof startServer>>;

/**
 * A launcher for starting Hunkyard outside any repository. It resolves a PR link or folder to a
 * local clone and serves that clone's ordinary workspace on its own loopback port, so each
 * repository keeps its own history, lease and token.
 */
export const startHub = async (port: number) => {
  const token = randomBytes(32).toString('hex');
  const origin = `http://127.0.0.1:${port}`;
  const workspaces = new Map<string, Workspace>();
  const open = async (root: string, pr?: string) => {
    let workspace = workspaces.get(root);
    if (!workspace) {
      workspace = await startServer(root, await freePort());
      workspaces.set(root, workspace);
    }
    await recordWorkspace(root, await repositoryOf(root));
    return `${workspace.origin}/#token=${workspace.token}${pr ? `&pr=${encodeURIComponent(pr)}` : ''}`;
  };
  const app = new Hono();
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('X-Frame-Options', 'DENY');
    if (c.req.header('host') !== new URL(origin).host) return problem(c, 403, 'Host not allowed');
    if (c.req.path.startsWith('/api/')) {
      const header = c.req.header('authorization') ?? '';
      const supplied = Buffer.from(header.startsWith('Bearer ') ? header.slice(7) : '');
      const expected = Buffer.from(token);
      if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected))
        return problem(c, 401, 'API authorization required');
      if (c.req.method !== 'GET') {
        if (c.req.header('origin') !== origin || c.req.header('x-hunkyard-csrf') !== '1')
          return problem(c, 403, 'Mutation requires exact Origin and CSRF header');
      }
    }
    await next();
  });
  app.onError((error, c) => problem(c, 400, error.message));
  app.get('/api/hub/recent', async (c) => {
    const found = await Promise.all(
      (await listWorkspaces()).map(async (entry) =>
        (await stat(entry.root).catch(() => null))?.isDirectory()
          ? { root: entry.root, name: basename(entry.root), repository: entry.repository ?? null }
          : null,
      ),
    );
    return c.json(found.filter((entry) => entry !== null));
  });
  app.post('/api/hub/open', async (c) => {
    const request = HubOpenRequestSchema.parse(await c.req.json());
    const match = request.input.match(prLink);
    if (!match) {
      if (request.folder) throw new Error('Paste a GitHub pull request link, or just a folder.');
      return c.json({ url: await open(await getRepoRoot(expand(request.input))) });
    }
    const repository = match[1] ?? '';
    const known = request.folder
      ? [{ root: expand(request.folder) }]
      : (await listWorkspaces()).filter(
          (entry) => entry.repository?.toLowerCase() === repository.toLowerCase(),
        );
    for (const candidate of known) {
      if (!(await stat(candidate.root).catch(() => null))?.isDirectory()) continue;
      const root = await getRepoRoot(candidate.root).catch(() => null);
      if (!root) continue;
      if ((await repositoryOf(root))?.toLowerCase() === repository.toLowerCase())
        return c.json({ url: await open(root, request.input) });
      if (request.folder) throw new Error(`That folder is not a clone of ${repository}.`);
    }
    return c.json({ needsFolder: true, repository });
  });
  app.get('/hub.js', (c) => c.body(hubScript, 200, { 'Content-Type': 'application/javascript' }));
  app.get('/hub.css', (c) => c.body(hubStyles, 200, { 'Content-Type': 'text/css' }));
  app.get('/', (c) =>
    c.html(
      '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Hunkyard</title><link rel="stylesheet" href="/hub.css"></head><body><main><h1>Hunkyard</h1><p class="lede">Paste a pull request link, or a repository folder.</p><form id="form"><input id="input" autocomplete="off" spellcheck="false" placeholder="https://github.com/owner/repo/pull/123" aria-label="Pull request link or folder"><div id="folder-row" hidden><p id="folder-note"></p><input id="folder" autocomplete="off" spellcheck="false" placeholder="/path/to/your/clone" aria-label="Local clone folder"></div><button type="submit" id="go">Open</button></form><p id="error" role="alert"></p><section id="recent-section" hidden><h2>Recent</h2><ul id="recent"></ul></section></main><script src="/hub.js"></script></body></html>',
      200,
      {
        'Content-Security-Policy':
          "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      },
    ),
  );
  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port });
  await new Promise<void>((resolveListening, reject) => {
    server.once('listening', resolveListening);
    server.once('error', reject);
  });
  return {
    token,
    origin,
    close: async () => {
      await Promise.all([...workspaces.values()].map((workspace) => workspace.close()));
      await new Promise<void>((resolveClosed, reject) => {
        server.close((error) => (error ? reject(error) : resolveClosed()));
        if ('closeAllConnections' in server) server.closeAllConnections();
      });
    },
  };
};
