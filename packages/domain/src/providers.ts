import { z } from 'zod';

export const ProviderSchema = z.enum([
  'ollama',
  'openai',
  'deepseek',
  'agentrouter',
  'claude-code',
  'codex',
  'lm-studio',
  'llama-cpp',
  'compatible',
]);
export type Provider = z.infer<typeof ProviderSchema>;
export const providerDefaults: Record<Provider, { endpoint: string; model: string }> = {
  ollama: { endpoint: 'http://127.0.0.1:11434', model: 'qwen2.5-coder:7b' },
  openai: { endpoint: 'https://api.openai.com', model: 'gpt-4.1-mini' },
  deepseek: { endpoint: 'https://api.deepseek.com', model: 'deepseek-flash' },
  agentrouter: { endpoint: 'https://co.agentrouter.org/v1', model: '' },
  'claude-code': { endpoint: 'https://api.anthropic.com', model: 'sonnet' },
  codex: { endpoint: 'https://chatgpt.com', model: '' },
  'lm-studio': { endpoint: 'http://127.0.0.1:1234/v1', model: 'qwen2.5-coder:7b' },
  'llama-cpp': { endpoint: 'http://127.0.0.1:8080/v1', model: 'qwen2.5-coder:7b' },
  compatible: { endpoint: 'http://127.0.0.1:8080/v1', model: 'qwen2.5-coder:7b' },
};
export const hostedProviderOrigins: Partial<Record<Provider, readonly string[]>> = {
  openai: ['https://api.openai.com'],
  deepseek: ['https://api.deepseek.com'],
  agentrouter: ['https://agentrouter.org', 'https://co.agentrouter.org'],
  'claude-code': ['https://api.anthropic.com'],
  codex: ['https://chatgpt.com', 'https://api.openai.com'],
};
export const isHostedProvider = (provider: Provider) =>
  hostedProviderOrigins[provider] !== undefined;
/** Hosted providers reached through the user's installed coding-agent CLI instead of HTTP. */
export const agentCliProviders: readonly Provider[] = ['claude-code', 'codex'];
export const isAgentCliProvider = (provider: Provider) => agentCliProviders.includes(provider);
/** The chat request a coding-agent CLI answers: only its messages are used. */
export const AgentCliChatBodySchema = z.object({
  messages: z.array(z.object({ role: z.string(), content: z.string() })).min(1),
});
/** `claude -p --output-format json` result. */
export const ClaudeCliResultSchema = z.object({
  type: z.literal('result'),
  is_error: z.boolean(),
  result: z.string(),
  usage: z
    .object({
      input_tokens: z.number().int().nonnegative(),
      output_tokens: z.number().int().nonnegative(),
      cache_read_input_tokens: z.number().int().nonnegative().optional(),
      cache_creation_input_tokens: z.number().int().nonnegative().optional(),
    })
    .optional(),
});
/** The `codex exec --json` events Hunkyard reads; other events are ignored. */
export const CodexCliEventSchema = z.union([
  z.object({
    type: z.literal('item.completed'),
    item: z.object({ type: z.literal('agent_message'), text: z.string() }),
  }),
  z.object({
    type: z.literal('turn.completed'),
    usage: z.object({
      input_tokens: z.number().int().nonnegative(),
      output_tokens: z.number().int().nonnegative(),
    }),
  }),
  z.object({ type: z.literal('turn.failed'), error: z.object({ message: z.string() }) }),
  z.object({ type: z.literal('error'), message: z.string() }),
]);
/** The fields Hunkyard reads from `codex debug models`. */
export const CodexCliModelCatalogSchema = z.object({
  models: z.array(z.object({ slug: z.string(), visibility: z.string(), priority: z.number() })),
});
