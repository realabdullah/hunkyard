import { listModels } from '@hunkyard/agents';
import { ModelTargetSchema } from '@hunkyard/domain';
import { expect, test } from 'vitest';

const saved = ModelTargetSchema.parse({ repository: 'fixture', cloudConsent: false });

test('local model listing reaches only loopback runtimes', async () => {
  const urls: string[] = [];
  const transport = async (url: URL) => {
    urls.push(url.href);
    return url.pathname === '/api/tags'
      ? { models: [{ name: 'qwen2.5-coder:7b' }, { name: 'llama3.2:3b' }] }
      : { data: [{ id: 'local-b' }, { id: 'local-a' }, { id: 'local-a' }] };
  };
  expect(await listModels(saved, 'ollama', 'http://127.0.0.1:11434', transport)).toEqual([
    'llama3.2:3b',
    'qwen2.5-coder:7b',
  ]);
  expect(await listModels(saved, 'lm-studio', 'http://127.0.0.1:1234/v1', transport)).toEqual([
    'local-a',
    'local-b',
  ]);
  for (const endpoint of ['http://localhost:11434', 'https://evil.test', 'http://10.0.0.2:11434'])
    await expect(listModels(saved, 'ollama', endpoint, transport)).rejects.toThrow(/loopback/);
  expect(urls).toEqual(['http://127.0.0.1:11434/api/tags', 'http://127.0.0.1:1234/v1/models']);
});

test('a hosted catalogue is requested only with consent for that exact destination', async () => {
  const requests: { url: string; key: string | undefined }[] = [];
  const transport = async (url: URL, _body: unknown, _signal: AbortSignal, key?: string) => {
    requests.push({ url: url.href, key });
    return { data: [{ id: 'deepseek-pro' }, { id: 'deepseek-flash' }] };
  };
  const secret = async () => 'deepseek-key';
  const consented = ModelTargetSchema.parse({
    repository: 'fixture',
    privacy: 'cloud-allowed',
    cloudConsent: true,
    approvedHostedOrigins: ['https://api.deepseek.com'],
  });
  for (const base of [
    saved,
    { ...consented, privacy: 'local-only' as const },
    { ...consented, approvedHostedOrigins: ['https://co.agentrouter.org'] },
  ])
    await expect(
      listModels(base, 'deepseek', 'https://api.deepseek.com', transport, secret),
    ).rejects.toThrow();
  expect(requests).toEqual([]);
  expect(
    await listModels(consented, 'deepseek', 'https://api.deepseek.com', transport, secret),
  ).toEqual(['deepseek-flash', 'deepseek-pro']);
  expect(requests).toEqual([{ url: 'https://api.deepseek.com/models', key: 'deepseek-key' }]);
});
