# Changelog

## 0.4.1

### Patch Changes

- 5d5b8ab: The npm package page now links to the Hunkyard website at hunkyard.abdspace.xyz.

## 0.4.0

### Minor Changes

- b1a53ea: Added Agent Handoff Mode: `hunkyard export --session <UUID|latest> --format agent-prompt` and a read-only outbound `hunkyard mcp` stdio server (`list_sessions`, `get_handoff`, `list_findings`, `get_finding_detail`) that defaults to user-accepted, unfixed findings and walkthrough notes with secret redaction.
- d764055: Added deterministic linter and compiler diagnostic ingestion via repeatable `--diagnostics <PATH|->` on `hunkyard review` (auto-detecting SARIF 2.1.0, `tsc`, ESLint JSON, and Biome JSON with 2 MB per-input limit, `safePath`/exclusion/snapshot filtering, secret redaction, 80-item / 8 KB cap, shared prompt-prefix grounding, and frozen session provenance).
- c245ca2: Added `hunkyard doctor --bench [--all-models | --models m1,m2] [--allow-paid] [--json]` to sequentially quick-check local models on structured output, `read_file` tool calling, synthetic micro-diffs (3 bugs + 1 clean, zero repository source sent), token speed, and overall verdict, while refusing hosted providers unless `--allow-paid` is passed.
- 9543f5a: Added Quick Terminal Review Mode: `--inline` grouped diff-excerpt output on `review` and `rerun`, interactive `--tui` triage on `review --tui` and `hunkyard triage [--session UUID|latest]` with SQLite persistence, and single-line TTY specialist progress.
- 80312ea: Fix full-file patch drafting for files over 8,000 characters, add a live collapsible review process stream, unify Quick/Standard/Deep/Custom specialist and verifier selection across Start, Rerun, and PR refresh, add multi-format handoff and findings export (Agent prompt, Markdown, Plain text, JSON, HTML, and PDF) with per-finding share actions, and resolve Atlas UI responsiveness and alignment issues.

### Patch Changes

- d109555: Skip retired-provider (`agentrouter`) sessions in SQLite history listing, retention, recovery, and backup verification while preserving original-path restore checks.

## 0.3.0

### Minor Changes

- 20a33e4: Review with your Claude Code or Codex plan: `--provider claude-code` or `--provider codex` runs the installed CLI with its tools off, from a temporary folder outside your repository that is removed afterwards, with a minimal environment. Both need cloud mode and repository consent. Claude Code uses a token from `claude setup-token` and a temporary home folder. Codex uses your `codex login`. `doctor` shows the CLI, its version and whether its login is usable.
- 20a33e4: Add OpenRouter provider (`--provider openrouter`, `https://openrouter.ai/api/v1`, `OPENROUTER_API_KEY`) with exact-origin repository consent, model listing and upstream forwarding disclosure.
- 20a33e4: Turn the model field in **Models & privacy** into a dropdown for every provider. Local runtimes list what they serve. OpenAI, DeepSeek and OpenRouter list their models once the repository has cloud consent for them. Codex lists the models it ships with, or your account's current list after consent. Claude Code offers its `sonnet`, `opus` and `haiku` aliases. **Other…** still accepts any name.
- 20a33e4: Remove the AgentRouter provider (`agentrouter`).
- 20a33e4: Move SQLite history to schema 12 so older readers refuse sessions from the new providers. Backups need the matching release.

### Patch Changes

- 480d874: Claude Code and Codex reviewers now start on Windows, including when installed through npm.
- 480d874: Update the bundled Hono web server to 4.13.24 to fix published security advisories.
- 480d874: Files with open findings now stand out on the review map with a count badge and a severity edge, and a "files with findings" button (or O) lists every finding by file so you can jump straight to one.
- 20a33e4: List images and media files, including SVG, in a review without sending them to reviewers.
- 480d874: The start screen now keeps Start review and Read it myself together below the inputs, so turning on the verifier no longer pushes Start review onto its own line.
- 480d874: Fix VS Code staged reviews failing the plan-fingerprint check after adaptive reviewer routing, and show actual CLI error details with a Show Output button in VS Code.

## 0.2.0 - 2026-11-02

### Security

- Updated zod to 4.x, `@hono/node-server` to 2.x and vite to 6.4.5 to clear the advisories reported by `pnpm audit`.

### Fixed

- Evidence inspector: long omission paths and expanded provenance lists wrap within shrinkable grid tracks; repeated limits group into expandable file lists, with changed-diff coverage distinguished from related-code limits. Long finding titles also fit the file inspector at intermediate widths. Removed clipping and negative horizontal gutters that masked overflow.
- Review workspace: visible AI patch drafting progress; responsive finding/file inspectors; searchable changed-file list and in-panel file navigation; explicit discussion model field; collapsible code with full-content copy; connected finding decision/fix summaries.
- Patch previews now show precise contextual Git hunks instead of a whole-file removal/addition. Finding-specific drafting targets the selected finding, including when a file has several findings.
- Generated history, diagnostics and patch backups receive repository-local Git exclusions automatically at CLI/writer startup. Existing tracked files and shared configuration are preserved.
- Review citation failures: changed lines carry explicit coordinates, repair receives targeted diagnostics, and an exact quote uniquely matching another changed line in the same file/side can correct a mistaken coordinate. The original line is retained and the correction is disclosed in finding details. Ambiguous, invented, context-only and cross-side evidence remains rejected. Prompt provenance v2 / SQLite schema 11 preserve earlier history; older backups require their matching release.
- Opt-in local rejection diagnostics: launch with `HUNKYARD_REVIEW_DIAGNOSTICS=1 hunkyard` to capture bounded redacted responses and expected-source feedback under ignored `.hunkyard/diagnostics/`. No extra model requests; diagnostic files require manual cleanup and may contain source or secrets missed by redaction.

### Changed

- Releases are now published from GitHub Actions with npm trusted publishing and provenance.

### Added

- `hunkyard` takes the next free port from 4317 when none is given. Start it outside a repository (or with `--hub`) and paste a PR link or folder in the browser. Hunkyard finds the local clone of a PR's repository from the repositories you've opened, asks for the folder the first time, and opens that repository's workspace with the PR prefilled. Nothing is cloned or fetched, and GitHub consent and local-only mode apply as before.
- Walkthrough mode: read a change yourself in dependency order, mark files read, leave line notes, then approve or request changes with a ready-to-paste message for your coding agent.
- Walkthrough-only sessions: `hunkyard review <scope> --walkthrough` or **Walk through it myself** on Home freezes the snapshot and opens it in Walkthrough mode without running reviewers, so no model is needed and nothing leaves your machine. Rerun one later to add an AI review.

## 0.1.0 - 2026-10-17

First public release, published to npm as `@hunkyard/cli`.

### Added

- `hunkyard` command: run it in any Git repository to open the review workspace in your browser. Install with `npm i -g @hunkyard/cli` or run once with `npx @hunkyard/cli`.
- Review any Git scope: staged changes (including partially staged files), unstaged or working-tree changes, a branch, a commit range or a GitHub pull request. Each review works on a frozen snapshot, so later edits don't change its results.
- Local model providers: Ollama, LM Studio, llama.cpp and any OpenAI-compatible server on your machine.
- Hosted providers (OpenAI, DeepSeek, AgentRouter), which need explicit per-repository consent and support cost limits. In local-only mode, nothing is sent off your machine and there is never a silent cloud fallback.
- Specialist reviewers for correctness, security, frontend and accessibility, architecture and performance, and testing, plus an optional verifier pass. Choose a review profile or define a custom reviewer workflow.
- Reads project instructions from `AGENTS.md`, `CLAUDE.md`, Copilot, Cursor and Qodo rule files, plus shareable team review policies.
- Browser workspace: a canvas for each review, a diff editor, keyboard triage, a command palette, and light and dark themes.
- Finding triage with statuses and dismissal reasons, threaded discussions, follow-up questions to the model, and suggested project rules.
- Fix suggestions as patch previews. A patch is applied only after you approve the exact change, with a backup kept. Hunkyard never stages, commits or pushes.
- GitHub pull request review through the GitHub CLI, with an optional summary comment that you confirm before it is posted.
- Optional local semantic search for extra review context, using a local embedding model.
- Persistent local history in SQLite: sessions, reruns, exports, retention controls, backup and restore.
- Review analytics and preset recommendations based on your own decisions.
- `hunkyard doctor`, `config`, `review`, `sessions` and other commands for working from the terminal.
- VS Code extension that runs reviews and opens findings next to your code.
