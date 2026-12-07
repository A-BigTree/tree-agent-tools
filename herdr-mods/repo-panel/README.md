# Repo Panel

A Herdr side-panel mod that replaces the built-in `Files` and `Changes` panels.

- **Files**: browse the focused terminal's folder as a lazy file tree; files with uncommitted changes carry an `A` / `M` / `D` / `U` mark.
- **Changes**: every file the current branch changed against its base, committed or not, shown as a compact directory tree with per-file `+N −N` and a dot on files that still have uncommitted edits.
- **Preview**: Markdown files render as rich text; other text files open read-only with syntax colors; a `预览 | Diff` switch shows the diff against the base (Changes) or against `HEAD` (Files).

The base is detected automatically: the merge-base with the first of `origin/HEAD`, `origin/main`, `origin/master`, `main`, `master`, `develop` that exists, else the empty tree. Click the base name in the Changes header to pick another branch.

## Install

```bash
cd herdr-mods/repo-panel
./sync.sh        # install the mod and build the Repo-Panel layout
./sync.sh --use  # install, then switch to it
```

`sync.sh` builds `Repo-Panel.json` from the layout you are using now and only swaps the two side-panel blocks, so the rest of your window (including a `multi-repo-sidebar` on the left) stays as it is. Herdr's built-in `Files` and `Changes` buttons then open this mod.

To add the mod to a layout by hand, replace the panel's two blocks with:

```json
{ "id": "files", "type": "block", "content": { "mod": "repo-panel", "props": { "tab": "files" } } }
{ "id": "changes", "type": "block", "content": { "mod": "repo-panel", "props": { "tab": "changes" } } }
```

The mod only runs read-only `git` commands and watches the repository folder; it makes no network requests. See `RECIPE.md` for details.

## Develop

```bash
node --test tests/*.test.mjs
herdr-app check mods/repo-panel
```
