# Hunkyard

AI code review for Git that runs on your machine.

Hunkyard freezes a read-only snapshot of your changes, reviews it with the model you choose, and opens a browser workspace where you work through the findings, discuss them and approve fixes.

## Features

- **Local by default.** Works with Ollama, LM Studio, llama.cpp or any OpenAI-compatible server on your machine, with `hunkyard doctor --bench` to quick-check installed models. Hosted models (OpenAI, DeepSeek, OpenRouter, Claude Code, Codex) only run with your consent for that repository.
- **Any change.** Staged, unstaged or working-tree changes, a branch, a commit range or a GitHub pull request.
- **Specialist reviewers.** Correctness, security, frontend and accessibility, architecture and performance, and testing, with an optional verification pass and `--diagnostics` ingestion for SARIF, `tsc`, ESLint and Biome output.
- **Follows your project rules.** Reads `AGENTS.md`, `CLAUDE.md`, and Copilot, Cursor and Qodo instruction files.
- **Browser or terminal.** Triage findings in the browser workspace or straight in the terminal with `--inline`, `--tui` and `hunkyard triage`.
- **Approval-gated agent handoff.** Export accepted findings with `hunkyard export --session latest --format agent-prompt` or connect Claude Code, Cursor and Codex over read-only `hunkyard mcp`.
- **Nothing changes without you.** Hunkyard never stages, commits or pushes. A fix is applied only after you preview and approve it.
- **Review it yourself.** Walkthrough mode lists a change in reading order, tracks what you've read and turns your notes into a message for your coding agent. No model needed.
- **History.** Reviews, findings and decisions are saved locally.

## Requirements

- Node.js 22.22 or later
- Git
- One of: a local model runtime such as [Ollama](https://ollama.com), an API key for a hosted provider, or a Claude Code or Codex subscription

## Install

```sh
npm install --global @hunkyard/cli
```

## Quick start

Pick a model and check that it answers:

```sh
hunkyard config --provider ollama --model qwen2.5-coder:7b
hunkyard doctor
```

Then open the workspace from inside a Git repository:

```sh
hunkyard
```

Choose what to review, start the review and work through the findings in the browser.

## Usage

### From the command line

```sh
hunkyard review --staged --inline
hunkyard review --staged --tui
hunkyard triage
hunkyard review --branch main --profile standard
pnpm tsc --noEmit 2>&1 | hunkyard review --staged --diagnostics -
hunkyard review --staged --walkthrough   # read it yourself, no model
hunkyard export --session latest --format agent-prompt
hunkyard mcp                             # read-only stdio MCP server for coding agents
hunkyard doctor --bench --all-models     # quick-check local models (no repo source sent)
hunkyard sessions
```

Run `hunkyard --help` for every command and option.

### Outside a repository

Run `hunkyard` anywhere else and paste a GitHub PR link or a folder path in the browser. A PR link opens in your local clone of that repository. The first time, Hunkyard asks where the clone is.

### GitHub pull requests

Install the [GitHub CLI](https://cli.github.com), run `gh auth login`, then:

```sh
hunkyard config --privacy cloud-allowed
hunkyard pr review 123 --allow-github
```

## Models

You can change all of these in **Models & privacy** in the workspace, too.

### Local

```sh
hunkyard config --provider ollama --endpoint http://127.0.0.1:11434 --model qwen2.5-coder:7b
```

Other local providers are `lm-studio`, `llama-cpp` and `compatible`. Each takes its own `--endpoint`, which must be a loopback address.

### Hosted

Set `OPENAI_API_KEY`, `DEEPSEEK_API_KEY` or `OPENROUTER_API_KEY`, then allow cloud review for the repository:

```sh
hunkyard config --provider deepseek --model <model> --privacy cloud-allowed --allow-cloud
```

### Claude Code and Codex

Review with your Claude Code or Codex subscription instead of an API key. The CLI must be installed.

Claude Code: run `claude setup-token`, set `CLAUDE_CODE_OAUTH_TOKEN` to the token it prints, then:

```sh
hunkyard config --provider claude-code --model sonnet --privacy cloud-allowed --allow-cloud
```

Codex: log in with `codex login`, then:

```sh
hunkyard config --provider codex --model <model> --privacy cloud-allowed --allow-cloud
```

Run `hunkyard doctor` to check that the CLI is ready.

### Going back to local only

```sh
hunkyard config --revoke-cloud
hunkyard config --privacy local-only
```

## VS Code

A companion extension lives in [`apps/vscode`](apps/vscode/README.md).

## Development

Requires pnpm 10.

```sh
pnpm install
pnpm build
pnpm check
```

## License

[MIT](LICENSE)
