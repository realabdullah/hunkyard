---
"@hunkyard/cli": minor
---

Added `hunkyard doctor --bench [--all-models | --models m1,m2] [--allow-paid] [--json]` to sequentially quick-check local models on structured output, `read_file` tool calling, synthetic micro-diffs (3 bugs + 1 clean, zero repository source sent), token speed, and overall verdict, while refusing hosted providers unless `--allow-paid` is passed.
