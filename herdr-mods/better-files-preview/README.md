# Better Files Preview

A Herdr side-panel mod that replaces the built-in `Files` and `Changes` panels.

- **Files**: browse the focused terminal's folder as a lazy file tree; files with uncommitted changes carry an `A` / `M` / `D` / `U` mark.
- **Changes**: every file the current branch changed against its base, committed or not, shown as a compact directory tree with per-file `+N −N` and a dot on files that still have uncommitted edits.
- **Preview**: Markdown files render as rich text; other text files open read-only with syntax colors; a `预览 | Diff` switch shows the diff against the base (Changes) or against `HEAD` (Files).

The base is detected automatically: the merge-base with the first of `origin/HEAD`, `origin/main`, `origin/master`, `main`, `master`, `develop` that exists, else the empty tree. Click the base name in the Changes header to pick another branch.

## Mermaid diagrams

A ` ```mermaid ` code block gets a **渲染** button in the preview. Clicking it runs the local `mmdc` (mermaid-cli), which draws the diagram in a headless browser and saves it as an SVG under Herdr's config folder; the same diagram is shown immediately the next time. Without `mmdc` on the machine, the block stays a plain code block and no button appears.

```bash
npm i -g @mermaid-js/mermaid-cli
```

On a Mac with Google Chrome installed, the mod has `mmdc` use that browser instead of downloading Chromium.

```mermaid
graph LR
  A[Markdown 预览] --> B{含 mermaid 代码块?}
  B -->|是| C[点击 渲染]
  C --> D[mmdc 生成 SVG]
  D --> E[面板内显示]
```

## Install

```bash
cd herdr-mods/better-files-preview
./sync.sh            # install the mod and add it to the layout you use now
./sync.sh --uninstall  # remove the mod and restore the layout
```

`sync.sh` keeps the layout you are using and only swaps the two side-panel blocks, so nothing new appears under `Settings → Look → Layout`. Herdr's built-in `Files` and `Changes` buttons then open this mod, and the rest of the window (including a `multi-repo-sidebar` on the left) stays as it is. The original layout is saved first; `--uninstall` puts it back.

One exception: Herdr replaces its own layouts (`main`, `terminals`, `win98`) every time it starts, so when one of those is active the script writes a copy named `<layout> + Better Files Preview` instead.

To add the mod to a layout by hand, replace the panel's two blocks with:

```json
{ "id": "files", "type": "block", "content": { "mod": "better-files-preview", "props": { "tab": "files" } } }
{ "id": "changes", "type": "block", "content": { "mod": "better-files-preview", "props": { "tab": "changes" } } }
```

The mod only runs read-only `git` commands and watches the repository folder; it makes no network requests. See `RECIPE.md` for details.

## Develop

```bash
node --test tests/*.test.mjs
herdr-app check mods/better-files-preview
```
