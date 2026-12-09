---
"@hunkyard/cli": minor
---

Review with your Claude Code or Codex plan: `--provider claude-code` or `--provider codex` runs the installed CLI with its tools off, from a temporary folder outside your repository that is removed afterwards, with a minimal environment. Both need cloud mode and repository consent. Claude Code uses a token from `claude setup-token` and a temporary home folder. Codex uses your `codex login`. `doctor` shows the CLI, its version and whether its login is usable.
