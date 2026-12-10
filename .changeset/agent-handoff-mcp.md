---
"@hunkyard/cli": minor
---

Added Agent Handoff Mode: `hunkyard export --session <UUID|latest> --format agent-prompt` and a read-only outbound `hunkyard mcp` stdio server (`list_sessions`, `get_handoff`, `list_findings`, `get_finding_detail`) that defaults to user-accepted, unfixed findings and walkthrough notes with secret redaction.
