import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startHub } from '@hunkyard/server/hub';
import { afterEach, expect, test } from 'vitest';
import { createGitFixture } from './git-fixture';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const setup = async () => {
  const config = await mkdtemp(join(tmpdir(), 'hunkyard-hub-'));
  const previous = process.env.HUNKYARD_USER_CONFIG;
  process.env.HUNKYARD_USER_CONFIG = join(config, 'config.json');
  const fixture = await createGitFixture();
  await fixture.git('remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  const hub = await startHub(4600 + Math.floor(Math.random() * 300));
  cleanups.push(async () => {
    await hub.close();
    await fixture.dispose();
    await rm(config, { recursive: true, force: true });
    if (previous === undefined) delete process.env.HUNKYARD_USER_CONFIG;
    else process.env.HUNKYARD_USER_CONFIG = previous;
  });
  const open = async (body: object, token = hub.token) =>
    fetch(`${hub.origin}/api/hub/open`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        origin: hub.origin,
        'x-hunkyard-csrf': '1',
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  return { fixture, open };
};
const link = 'https://github.com/acme/widgets/pull/7';

test('a PR link resolves to the clone whose origin matches, and asks for a folder otherwise', async () => {
  const { fixture, open } = await setup();
  const unknown = await (await open({ input: link })).json();
  expect(unknown).toEqual({ needsFolder: true, repository: 'acme/widgets' });

  const wrong = await open({ input: 'https://github.com/other/repo/pull/1', folder: fixture.root });
  expect(wrong.status).toBe(400);

  const supplied = (await (await open({ input: link, folder: fixture.root })).json()) as {
    url: string;
  };
  expect(supplied.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/#token=[0-9a-f]{64}&pr=/);

  // The folder is remembered, so the same link now needs no folder.
  const remembered = (await (await open({ input: link })).json()) as { url: string };
  expect(remembered.url).toContain(`pr=${encodeURIComponent(link)}`);
});

test('the launcher refuses requests without its token', async () => {
  const { open } = await setup();
  expect((await open({ input: link }, 'wrong')).status).toBe(401);
});
