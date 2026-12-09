# Changesets

Add a changeset for any user-facing change:

```bash
pnpm changeset
```

When preparing a release, consume all pending changesets, bump `@hunkyard/cli` and `hunkyard-vscode`, and update `CHANGELOG.md`:

```bash
pnpm version-packages
```
