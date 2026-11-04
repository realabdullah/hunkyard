import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { access, lstat, mkdir, mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import {
  AgentCliChatBodySchema,
  ClaudeCliResultSchema,
  CodexCliEventSchema,
  type ModelTarget,
  type Provider,
} from '@hunkyard/domain';

type Message = { role: string; content: string };
type RunDirectory = { root: string; cwd: string; home: string; temp: string };
type CliReply = { text: string; inputTokens?: number; outputTokens?: number };
type Adapter = {
  label: string;
  binary: string;
  binaryOverride: string;
  args: (target: ModelTarget, system: string, run: RunDirectory) => string[];
  input: (system: string, conversation: string) => string;
  env: (run: RunDirectory, token: string | undefined) => Record<string, string>;
  parse: (stdout: string) => CliReply;
};

const outputLimit = 2 * 1024 * 1024;
const errorLimit = 16 * 1024;
const runPrefix = 'hunkyard-cli-';
const staleAfterMs = 60 * 60 * 1000;
const passthroughEnv = [
  'PATH',
  'USER',
  'LOGNAME',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'HTTPS_PROXY',
  'HTTP_PROXY',
  'NO_PROXY',
  'https_proxy',
  'http_proxy',
  'no_proxy',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
  'NODE_EXTRA_CA_CERTS',
];

const parseJson = (text: string, label: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${label} returned output Hunkyard could not read.`);
  }
};

const parseClaude = (stdout: string): CliReply => {
  const result = ClaudeCliResultSchema.parse(parseJson(stdout.trim(), 'Claude Code'));
  if (result.is_error) throw new Error(`Claude Code: ${result.result.slice(0, 300)}`);
  const usage = result.usage;
  return {
    text: result.result,
    ...(usage && {
      inputTokens:
        usage.input_tokens +
        (usage.cache_read_input_tokens ?? 0) +
        (usage.cache_creation_input_tokens ?? 0),
      outputTokens: usage.output_tokens,
    }),
  };
};

const parseCodex = (stdout: string): CliReply => {
  let reply: CliReply | undefined;
  for (const line of stdout.split('\n')) {
    if (!line.trim()) continue;
    const event = CodexCliEventSchema.safeParse(parseJson(line, 'Codex'));
    if (!event.success) continue;
    const data = event.data;
    if (data.type === 'item.completed') reply = { ...reply, text: data.item.text };
    else if (data.type === 'turn.completed' && reply)
      reply = {
        ...reply,
        inputTokens: data.usage.input_tokens,
        outputTokens: data.usage.output_tokens,
      };
    else if (data.type === 'turn.failed') throw new Error(`Codex: ${data.error.message}`);
    else if (data.type === 'error') throw new Error(`Codex: ${data.message}`);
  }
  if (!reply) throw new Error('Codex finished without an answer.');
  return reply;
};

const adapters: Partial<Record<Provider, Adapter>> = {
  'claude-code': {
    label: 'Claude Code',
    binary: 'claude',
    binaryOverride: 'HUNKYARD_CLAUDE_CODE_BIN',
    args: (target, system) => [
      '-p',
      '--output-format',
      'json',
      '--tools',
      '',
      '--no-session-persistence',
      '--setting-sources',
      '',
      '--strict-mcp-config',
      '--disable-slash-commands',
      '--system-prompt',
      system,
      '--model',
      target.model,
    ],
    input: (_system, conversation) => conversation,
    // A throwaway home and config folder keep every file Claude Code writes inside the run folder.
    env: (run, token) => {
      if (!token)
        throw new Error(
          'Claude Code needs a token: run `claude setup-token`, then store it with `hunkyard config --provider claude-code --store-key`.',
        );
      return {
        HOME: run.home,
        CLAUDE_CONFIG_DIR: join(run.home, '.claude'),
        CLAUDE_CODE_OAUTH_TOKEN: token,
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      };
    },
    parse: parseClaude,
  },
  codex: {
    label: 'Codex',
    binary: 'codex',
    binaryOverride: 'HUNKYARD_CODEX_BIN',
    args: (target, _system, run) => [
      'exec',
      '--json',
      '--sandbox',
      'read-only',
      '--ephemeral',
      '--ignore-user-config',
      '--ignore-rules',
      '--skip-git-repo-check',
      '-C',
      run.cwd,
      ...(target.model ? ['-m', target.model] : []),
      '-',
    ],
    input: (system, conversation) => `${system}\n\n${conversation}`,
    // Codex keeps its login in the user's Codex home, so that home is passed through unchanged.
    env: () => {
      const home = process.env.HOME;
      if (!home) throw new Error('Codex needs HOME to find its login.');
      return {
        HOME: home,
        ...(process.env.CODEX_HOME ? { CODEX_HOME: process.env.CODEX_HOME } : {}),
      };
    },
    parse: parseCodex,
  },
};

const adapterFor = (target: ModelTarget) => {
  const adapter = adapters[target.provider];
  if (!adapter) throw new Error('This provider has no coding-agent CLI.');
  return adapter;
};

const resolveExecutable = async (adapter: Adapter) => {
  const override = process.env[adapter.binaryOverride];
  if (override !== undefined && !isAbsolute(override))
    throw new Error(`${adapter.binaryOverride} must be an absolute path.`);
  const candidates = override
    ? [override]
    : (process.env.PATH ?? '')
        .split(delimiter)
        .filter(isAbsolute)
        .map((directory) => join(directory, adapter.binary));
  for (const candidate of candidates) {
    try {
      const path = await realpath(candidate);
      await access(path, constants.X_OK);
      return path;
    } catch {}
  }
  throw new Error(`${adapter.label} CLI (\`${adapter.binary}\`) was not found on PATH.`);
};

/** Removes run folders a crashed process left behind; only this user's, never through a link. */
const sweepStaleRuns = async () => {
  const base = tmpdir();
  const uid = process.getuid?.();
  for (const name of await readdir(base).catch(() => [])) {
    if (!name.startsWith(runPrefix)) continue;
    const path = join(base, name);
    const stat = await lstat(path).catch(() => undefined);
    if (
      stat?.isDirectory() &&
      !stat.isSymbolicLink() &&
      (uid === undefined || stat.uid === uid) &&
      Date.now() - stat.mtimeMs > staleAfterMs
    )
      await rm(path, { recursive: true, force: true });
  }
};

const withRunDirectory = async <T>(operation: (run: RunDirectory) => Promise<T>) => {
  await sweepStaleRuns();
  const root = await realpath(await mkdtemp(join(tmpdir(), runPrefix)));
  const run = {
    root,
    cwd: join(root, 'cwd'),
    home: join(root, 'home'),
    temp: join(root, 'tmp'),
  };
  try {
    for (const path of [run.cwd, run.home, run.temp]) await mkdir(path, { mode: 0o700 });
    return await operation(run);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
};

const execute = (
  executable: string,
  args: string[],
  input: string,
  env: Record<string, string>,
  cwd: string,
  signal: AbortSignal,
) =>
  new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    signal.throwIfAborted();
    const child = spawn(executable, args, { cwd, env, shell: false, stdio: 'pipe' });
    let stdout = '';
    let stderr = '';
    let failure: Error | undefined;
    const stop = (error: Error) => {
      failure ??= error;
      child.kill('SIGKILL');
    };
    const abort = () => stop(new Error('Model request cancelled or timed out.'));
    signal.addEventListener('abort', abort, { once: true });
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk;
      if (Buffer.byteLength(stdout) > outputLimit) stop(new Error('Model response exceeds 2 MiB.'));
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      if (stderr.length < errorLimit) stderr += chunk.slice(0, errorLimit - stderr.length);
    });
    child.stdin.on('error', () => {});
    child.on('error', (error) => stop(error));
    child.on('close', (code) => {
      signal.removeEventListener('abort', abort);
      if (failure) reject(failure);
      else resolve({ code, stdout, stderr });
    });
    child.stdin.end(input);
  });

const unfence = (text: string) =>
  /^\s*```(?:json)?\s*\n([\s\S]*?)\n```\s*$/.exec(text)?.[1] ?? text;

const conversationText = (messages: Message[]) =>
  messages.length === 1
    ? (messages[0]?.content ?? '')
    : messages.map((message) => `## ${message.role}\n${message.content}`).join('\n\n');

/** Answers one chat request through the user's coding-agent CLI, with no tools and no repository access. */
export const runAgentCli = async (
  target: ModelTarget,
  body: unknown,
  signal: AbortSignal,
  token: string | undefined,
) => {
  const adapter = adapterFor(target);
  const executable = await resolveExecutable(adapter);
  const { messages } = AgentCliChatBodySchema.parse(body);
  const system = messages
    .filter((message) => message.role === 'system')
    .map((message) => message.content)
    .join('\n\n');
  const conversation = conversationText(messages.filter((message) => message.role !== 'system'));
  return withRunDirectory(async (run) => {
    const env = {
      ...Object.fromEntries(
        passthroughEnv.flatMap((key) => {
          const value = process.env[key];
          return value === undefined ? [] : [[key, value]];
        }),
      ),
      TERM: 'dumb',
      TMPDIR: run.temp,
      ...adapter.env(run, token),
    };
    const result = await execute(
      executable,
      adapter.args(target, system, run),
      adapter.input(system, conversation),
      env,
      run.cwd,
      signal,
    );
    const exited = () =>
      new Error(
        `${adapter.label} exited with code ${result.code ?? 'unknown'}: ${result.stderr.trim().split('\n')[0]?.slice(0, 300) || 'no details'}`,
      );
    if (result.code !== 0 && !result.stdout.trim()) throw exited();
    const reply = adapter.parse(result.stdout);
    if (result.code !== 0) throw exited();
    return {
      choices: [
        { message: { role: 'assistant', content: unfence(reply.text) }, finish_reason: 'stop' },
      ],
      usage: { prompt_tokens: reply.inputTokens, completion_tokens: reply.outputTokens },
    };
  });
};

/** Confirms the CLI is installed; a CLI cannot list models, so the configured one is reported. */
export const probeAgentCli = async (target: ModelTarget) => {
  await resolveExecutable(adapterFor(target));
  return { data: [{ id: target.model }] };
};
