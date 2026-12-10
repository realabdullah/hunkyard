---
"@hunkyard/cli": minor
---

Added deterministic linter and compiler diagnostic ingestion via repeatable `--diagnostics <PATH|->` on `hunkyard review` (auto-detecting SARIF 2.1.0, `tsc`, ESLint JSON, and Biome JSON with 2 MB per-input limit, `safePath`/exclusion/snapshot filtering, secret redaction, 80-item / 8 KB cap, shared prompt-prefix grounding, and frozen session provenance).
