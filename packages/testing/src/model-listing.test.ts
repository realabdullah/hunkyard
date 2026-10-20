import { listLocalModels } from '@hunkyard/agents';
import { ModelTargetSchema } from '@hunkyard/domain';
import { expect, test } from 'vitest';

const saved = ModelTargetSchema.parse({ repository: 'fixture', cloudConsent: false });

test('local model listing reaches only loopback runtimes and never hosted catalogues', async () => {
  const urls: string[] = [];
  const transport = async (url: URL) => {
    urls.push(url.href);
    return url.pathname === '/api/tags'
      ? { models: [{ name: 'qwen2.5-coder:7b' }, { name: 'llama3.2:3b' }] }
      : { data: [{ id: 'local-b' }, { id: 'local-a' }, { id: 'local-a' }] };
  };
  expect(await listLocalModels(saved, 'ollama', 'http://127.0.0.1:11434', transport)).toEqual([
    'llama3.2:3b',
    'qwen2.5-coder:7b',
  ]);
  expect(await listLocalModels(saved, 'lm-studio', 'http://127.0.0.1:1234/v1', transport)).toEqual([
    'local-a',
    'local-b',
  ]);
  for (const endpoint of ['http://localhost:11434', 'https://evil.test', 'http://10.0.0.2:11434'])
    await expect(listLocalModels(saved, 'ollama', endpoint, transport)).rejects.toThrow(/loopback/);
  await expect(
    listLocalModels(saved, 'deepseek', 'https://api.deepseek.com', transport),
  ).rejects.toThrow(/local runtimes/);
  expect(urls).toEqual(['http://127.0.0.1:11434/api/tags', 'http://127.0.0.1:1234/v1/models']);
});
