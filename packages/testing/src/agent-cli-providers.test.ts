import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModelGateway } from '@hunkyard/agents';
import { updateConfig } from '@hunkyard/context';
import { ModelTargetSchema, providerDefaults, validateTarget } from '@hunkyard/domain';
import { expect, test } from 'vitest';

const cliTarget = (provider: 'claude-code' | 'codex') =>
  ModelTargetSchema.parse({
    provider,
    model: provider === 'codex' ? 'fixture-model' : providerDefaults[provider].model,
    endpoint: providerDefaults[provider].endpoint,
    privacy: 'cloud-allowed',
    cloudConsent: true,
    approvedHostedOrigins: [providerDefaults[provider].endpoint],
    repository: 'fixture',
  });

test('agent CLI providers need cloud mode, repository consent and their own vendor origin', () => {
  for (const provider of ['claude-code', 'codex'] as const) {
    const target = cliTarget(provider);
    expect(validateTarget(target).origin).toBe(providerDefaults[provider].endpoint);
    for (const update of [
      { privacy: 'local-only' as const },
      { cloudConsent: false },
      { approvedHostedOrigins: [] },
      { endpoint: 'https://co.agentrouter.org' },
      { endpoint: 'http://127.0.0.1:11434' },
      { endpoint: `${target.endpoint}/v1` },
    ])
      expect(() => validateTarget({ ...target, ...update })).toThrow();
  }
});

test('the HTTP gateway never sends a request for an agent CLI provider', async () => {
  let requests = 0;
  const gateway = createModelGateway(
    async () => {
      requests++;
      return {};
    },
    async () => 'fixture-token',
  );
  for (const provider of ['claude-code', 'codex'] as const)
    await expect(
      gateway.request(
        cliTarget(provider),
        '/v1/chat/completions',
        {},
        new AbortController().signal,
      ),
    ).rejects.toThrow(/installed CLI/);
  expect(requests).toBe(0);
});

test('repository consent for Claude Code grants only the Anthropic origin and revokes cleanly', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'hunkyard-cli-config-'));
  const root = await mkdtemp(join(tmpdir(), 'hunkyard-cli-repo-'));
  const previous = process.env.HUNKYARD_USER_CONFIG;
  process.env.HUNKYARD_USER_CONFIG = join(directory, 'config.json');
  try {
    const granted = await updateConfig(root, {
      model: {
        provider: 'claude-code',
        endpoint: providerDefaults['claude-code'].endpoint,
        model: 'sonnet',
        privacy: 'cloud-allowed',
      },
      allowCloud: true,
    });
    expect(granted.approvedHostedOrigins).toEqual(['https://api.anthropic.com']);
    expect(granted.cloudConsent).toBe(true);
    expect(() => validateTarget(granted)).not.toThrow();
    const revoked = await updateConfig(root, { allowCloud: false });
    expect(revoked.cloudConsent).toBe(false);
    expect(() => validateTarget(revoked)).toThrow(/consent/);
  } finally {
    if (previous === undefined) delete process.env.HUNKYARD_USER_CONFIG;
    else process.env.HUNKYARD_USER_CONFIG = previous;
    await rm(directory, { recursive: true, force: true });
    await rm(root, { recursive: true, force: true });
  }
});
