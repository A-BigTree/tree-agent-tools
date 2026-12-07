# Better Files Preview

A Herdr side-panel mod that replaces the built-in `Files` and `Changes` blocks. `Files` browses the focused terminal's folder as a lazy tree and marks files with uncommitted changes. `Changes` lists every file the current branch changed against its base, committed or not, as a compact directory tree with `+N −N` per file. Clicking a file opens a preview: Markdown renders as rich text, other text opens read-only with syntax colors, and a `预览 | Diff` switch shows the diff.

## What you see

The mod fills the side panel (368px by default) as a rounded card on `background` with a `border`. It has three identities, chosen by its layout props.

- **Files header**, 42px: `Files`, then the folder name on the right in `dim`.
- **Changes header**, 42px: `Changes`, a file count, the base name (for example `main` or `origin/main`) in `muted`, then `+N` in `ansi2` and `−N` in `ansi1`. Click the base name to pick another one. A failed git read adds a `!` with the error as its tooltip.
- **File row**, 26px: a chevron for an open or closed folder (files get a 12px gap instead), a folder or file icon in `muted`, the name, and in the Files view an `A` / `M` / `D` / `U` mark for uncommitted changes (`A` in `ansi2`, `D` and `U` in `ansi1`, `M` in `blocked`). Each nesting level adds 14px.
- **Change row**, 26px: the status letter in the same colors (untracked files show `A`), the icon, the name (a rename shows `old → new`), then `+N` and `−N`. Folder rows show the number of files beneath them. A 5px `working` dot marks files that still have uncommitted edits.
- **Preview header**, 42px: `←` to go back, a `预览 | Diff` segmented control (`selected` background on the active half), and the file path on the right.
- **Markdown preview**: rendered headings, lists, code blocks and links. Relative links open the target file in the panel; `http(s)` and `mailto:` links open in the system browser.
- **Mermaid block**: when `mmdc` is installed, a bordered row with `mermaid 图表` and a `渲染` button; while drawing it says `渲染中…`, then the diagram shows as an image inside a horizontally scrolling frame. A failed render shows the error and a `重试` button. Without `mmdc` the block stays a normal code block.
- **Diff**: monospaced rows with a line-number gutter; `+` rows are tinted `ansi2`, `−` rows `ansi1`, hunk headers sit on `raised`. At most 1,500 rows and 4,000 characters per row.

All colors come from `theme()`: `background`, `border`, `foreground`, `muted`, `dim`, `selected`, `hover`, `raised`, `popover`, `working`, `accent`, `ansi1`, `ansi2`.

## How it behaves

- The panel follows the focused terminal. Its folder is the focused pane's `cwd`, else the focused terminal's `cwd`, else the active space's folder. Remote spaces run git on their machine through `exec`'s `on`.
- A visit to another folder starts a new context; results from the previous folder are dropped. Expanded folders are remembered per folder while the mod is open.
- Folders load one level at a time: 500 entries per folder, 5,000 in total, folders first. Clicking a folder expands or collapses it.
- Clicking a file opens its preview. `.md` and `.markdown` files start in `预览`; in the Changes view every other file starts in `Diff`; in the Files view they start in `预览`. Deleted files open in `Diff` because they have no content to preview. The last choice per file extension is remembered for the session.
- A Markdown preview is split at ` ```mermaid ` fences. The text parts render through `TextView.markdown`; each diagram is its own block. When a Markdown file with diagrams first opens, the mod runs `mmdc --version` once; only when that succeeds does it draw the `渲染` buttons.
- Rendering writes the diagram to `cache/better-files-preview-mermaid/` in Herdr's config folder (`<theme>-<id>.mmd`, `.json`, `.svg`; the id is a hash of the diagram text, so an edited diagram renders again and the theme prefix keeps dark and light output apart) and runs `mmdc -i <name>.mmd -o <name>.svg -b transparent -c <name>.json`. The config turns off `htmlLabels`, because Herdr cannot draw the HTML labels mermaid uses by default, and picks mermaid's `dark` or `default` theme from the Herdr background color. On macOS with Google Chrome installed it also passes `-p puppeteer.json` so `mmdc` uses that browser instead of a downloaded Chromium. A diagram whose SVG already exists shows without running `mmdc`.
- `Diff` in the Changes view is `git diff <base> -- <path>`; untracked files show their whole content as added lines. `Diff` in the Files view is against `HEAD`, and a clean file reports `没有未提交的改动`.
- Files over 1 MiB cannot be read (`readTextFile`'s limit); text over 400,000 characters is truncated; binary files report that there is no text preview.

Base detection, in order:

1. An override saved in `shared("better-files-preview.base")`, a map from `[machine, repo root]` to a ref.
2. The first of `origin/HEAD`, `origin/main`, `origin/master`, `main`, `master`, `develop` that exists: the base is its merge-base with `HEAD`, the commit the branch forked from, so committed and pushed changes count.
3. The empty tree, which lists the whole repository as added.

The branch's own upstream is never used: its merge-base with `HEAD` only tells how far the branch is pushed, which hides pushed commits.

The base picker is this same mod under `props().panel === "base"`, opened as a 260×320 popup. It lists `自动检测` and up to 200 refs from `git for-each-ref`; choosing one writes the shared map and closes the popup. An override whose ref no longer exists is removed and detection runs again.

Changed files come from three reads against the base: `git diff --name-status -M -z`, `git ls-files --others --exclude-standard -z` and `git diff --numstat -M -z`. The first covers committed, staged and unstaged changes together. At most 2,000 files are listed.

The tree keeps only the folders on the way to a changed file. Folders start expanded; a click folds one. The list scrolls once to the row matching the focused folder.

## Built from

```text
mods/better-files-preview/
  mod.json
  main.js
  lib/git-changes.js
  lib/tree.js
  lib/links.js
  lib/location.js
  lib/mermaid.js
  icons/{chevron-down,chevron-right,file,folder}.svg
  THIRD_PARTY.md
tools/build-layout.mjs
```

`mod.json`:

```json
{ "version": "0.1.0", "place": "none", "title": "Better Files Preview" }
```

## Install

```sh
app="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
mkdir -p "$app/mods"
rm -rf "$app/mods/better-files-preview"
cp -R mods/better-files-preview "$app/mods/better-files-preview"
herdr-app check "$app/mods/better-files-preview"
cp "$app/layouts/Multi-Repo-Sidebar.json" "$app/cache/better-files-preview/layout-Multi-Repo-Sidebar.json"
node tools/build-layout.mjs "$app/layouts/Multi-Repo-Sidebar.json" "$app/layouts/Multi-Repo-Sidebar.json.better-files-preview.tmp"
mv "$app/layouts/Multi-Repo-Sidebar.json.better-files-preview.tmp" "$app/layouts/Multi-Repo-Sidebar.json"
```

`sync.sh` does the same for the layout named in `shared.json`'s `layout` (`main` when that file is missing or its layout has no `panel-body` stack). It adds no layout of its own: the mod is a side-panel add-on, so the layout in use keeps its name and its card under `Settings → Look → Layout`. The original file is saved under `cache/better-files-preview/` and `./sync.sh --uninstall` puts it back and removes the mod.

Herdr replaces its own layouts (the ones listed as `layout:<name>` in `installed.json`: `main`, `terminals`, `win98`) at every start, so an edit to one of them would not survive. When the active layout is one of those, `sync.sh` writes the result to a new file, `<name> + Better Files Preview`, and `--uninstall` removes it again.

The layout step is needed because Herdr shows one layout at a time and a layout describes the whole window. `tools/build-layout.mjs` returns the source layout with only the `files` and `changes` blocks under `panel-body` replaced:

```json
{ "mod": "better-files-preview", "props": { "tab": "files" } }
{ "mod": "better-files-preview", "props": { "tab": "changes" } }
```

The built-in `tabs` mod finds the panel by the ids `panel` and `panel-body` and draws a `Files` and a `Changes` button for the block ids `files` and `changes`, so the mod keeps those ids and needs no change to any shipped mod.

Data path:

- `spaces`, `panes`, `focused` from `herdr` decide the folder and the machine.
- `git rev-parse --show-toplevel` decides whether the folder is in a repository.
- `git status --porcelain=v1 -z --untracked-files=all --no-renames` gives the uncommitted marks.
- `readTextFile` reads previews; `watchFolder` watches the repository root.

Herdr API and commands used:

- Views: `View`, `div`, `svg`, `image`, `v_flex`, `h_flex`, `ScrollHandle`, `Scrollbar`, `TextView`, `Editor`, `EditorState`, `v_virtual_list`.
- Read: `spaces`, `panes`, `focused`, `theme`, `settings`, `window`, `shared`, `props`, `checking`, `appHome`.
- Actions: `setShared`, `openOverlay`, `closeOverlay`, `writeTextFile`.
- Process/files: `exec("git", ...)`, `exec("mmdc", ...)` for diagrams, `exec("open" | "xdg-open" | "cmd", ...)` for web links, `readTextFile`, `watchFolder`.

Git reads, per repository root:

```sh
git --no-optional-locks -c core.fsmonitor=false -c diff.autoRefreshIndex=false status --porcelain=v1 -z --untracked-files=all --no-renames
git … rev-parse --verify HEAD
git … rev-parse --verify --quiet <ref>
git … merge-base HEAD <ref>
git … diff --name-status -M -z <base>
git … ls-files --others --exclude-standard -z
git … diff --numstat -M -z <base>
git … diff <base | HEAD> --no-ext-diff --no-textconv --no-color -- <path>
```

Refresh: `watchFolder` marks the context dirty and a 500ms tick reloads; a 10s poll is the fallback; work pauses while the window is inactive. A failed read keeps the previous list and shows `!` in the header. The base is resolved again only when `HEAD` or the saved override changes.

No `keys.json`: this mod defines no shortcuts.

## Watch out

- **This mod runs programs and reads outside its own folder.** It calls `exec("git", ...)` in the focused folder's repository and watches the repository root with `watchFolder`. Every git call is read-only and starts with `--no-optional-locks`, so it never creates `.git/index.lock`.
- Web links in a Markdown preview are opened with the system's `open`, `xdg-open` or `cmd /c start`. Only `http`, `https` and `mailto` URLs are passed to it; links that would leave the repository are ignored.
- **Rendering a diagram runs `mmdc`**, a program from outside this mod, and it starts a headless browser. This only happens after a click on `渲染`, and only when `mmdc` is installed. The rendered files stay in `cache/better-files-preview-mermaid/` under Herdr's config folder until removed by hand.
- `sync.sh` edits the layout that was active at install time. Reinstalling another mod's layout afterwards (for example `multi-repo-sidebar`'s `sync.sh`, which copies its own layout file) brings back Herdr's built-in side panel; run this `sync.sh` again afterwards.
- The icon paths contain `mods/better-files-preview/`; renaming the folder requires changing `icon()` in `main.js`.
- The panel is not resizable in the shipped layouts; long names are truncated.
- The preview of a file that changes on disk does not reload by itself; open it again to see the new content.

## Done when

1. `herdr-app check mods/better-files-preview` prints `check passed`.
2. The `Files` button shows the focused folder's tree; folders expand and collapse; files with uncommitted changes carry a mark.
3. Clicking a `.md` file shows rendered Markdown; clicking a relative link in it opens that file; `←` returns to the tree.
4. The `Changes` button shows every file changed on the branch against its base, including committed files, as a tree with per-file `+N −N` and a dot on files with uncommitted edits.
5. Clicking the base name opens the branch list; choosing one changes the list; `自动检测` restores detection.
6. `Diff` shows line numbers and tinted rows for a committed file, and a whole untracked file as added lines.
7. `herdr-app status` reports `errors: []` after switching layouts.
