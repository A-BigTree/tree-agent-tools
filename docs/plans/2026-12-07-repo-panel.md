# Repo Panel Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

> 2026-12-07 修订：mod 最终定名为 `better-files-preview`（原 `repo-panel`），包目录为 `herdr-mods/better-files-preview/`，设计文档为 `2026-12-07-better-files-preview-design.md`。下文中的 `repo-panel` 均指该 mod 的旧名。

**Goal:** 新建独立 Herdr mod `repo-panel`：右侧面板里浏览当前目录、以目录树查看当前分支相对基线的全部变更、Markdown 渲染预览与 Diff。

**Architecture:** `lib/` 下四个无依赖的纯函数模块（git 输出解析、目录树、链接解析、定位）用 `node --test` 覆盖；`main.js` 只做 IO 与渲染。`tools/build-layout.mjs` 把任意源 layout 的 `panel-body` 下 `files` / `changes` 两个 block 指向新 mod，由 `sync.sh` 在安装时生成 `Repo-Panel.json`。`multi-repo-sidebar` 包不改动。

**Tech Stack:** Herdr mod API（`herdr` 模块：`exec`、`readTextFile`、`watchFolder`、`shared`、`openOverlay`）、`gpui-kit` / `gpui-base`（`TextView.markdown`、`Editor`、`v_virtual_list`、`Scrollbar`）、Node.js `node --test`、Bash。

设计文档：`docs/plans/2026-12-07-better-files-preview-design.md`。工作目录：`/Users/wangshuxin05/Desktop/study/github/tree-agent-tools`，分支 `feat/repo-panel`。下文路径均相对 `herdr-mods/repo-panel/`，除非写了完整路径。

**与设计文档的一处偏差**：Files 视图点击任意文件默认进入「预览」（源码），Changes 视图里 `.md` 默认「预览」、其他默认「Diff」。设计稿写的是「其他默认 Diff」，但 Files 视图里干净文件没有 diff，默认预览才有内容。

---

### Task 0: 用临时仓库确认 git 的 `-z` 输出格式

解析器的测试要对着真实输出写，先取样。

**Step 1: 造一个包含修改、重命名、未跟踪文件的仓库并打印 `-z` 输出**

```bash
d=$(mktemp -d) && cd "$d" && git init -q && git commit -q --allow-empty -m init \
  && mkdir -p a/b && echo old > keep.txt && echo x > a/b/gone.txt && git add -A && git commit -q -m base \
  && echo new > keep.txt && git mv a/b/gone.txt a/b/renamed.txt && echo y > a/new.txt \
  && git --no-optional-locks diff --name-status -M -z HEAD | tr '\0' '\n' \
  && echo --- && git --no-optional-locks diff --numstat -M -z HEAD | tr '\0' '\n' \
  && echo --- && git --no-optional-locks status --porcelain=v1 -z --untracked-files=all --no-renames | tr '\0' '\n'
```

Expected（git 2.45.1 实测）：`name-status` 的重命名是三段 `R100` / 旧路径 / 新路径，各段以 NUL 分隔；`numstat` 每条是 `add<TAB>del<TAB>path<NUL>`，重命名时 path 为空，后跟 `old<NUL>new<NUL>`；`status` 每条是 `XY 路径<NUL>`，未跟踪是 `?? a/new.txt`。Task 1 的测试夹具已按此格式写好。

**Step 2: 清理**

```bash
rm -rf "$d"
```

---

### Task 1: 包骨架 + `lib/git-changes.js`

**Files:**
- Create: `package.json`
- Create: `mods/repo-panel/mod.json`
- Create: `mods/repo-panel/lib/git-changes.js`
- Test: `tests/git-changes.test.mjs`

**Step 1: 建目录与元信息**

```bash
cd /Users/wangshuxin05/Desktop/study/github/tree-agent-tools/herdr-mods
mkdir -p repo-panel/mods/repo-panel/lib repo-panel/mods/repo-panel/icons repo-panel/tests repo-panel/tools
```

`package.json`（与 `multi-repo-sidebar/package.json` 同风格）：

```json
{
  "name": "repo-panel",
  "private": true,
  "type": "module",
  "scripts": {
    "test": "node --test tests/*.test.mjs",
    "check": "herdr-app check mods/repo-panel"
  }
}
```

`mods/repo-panel/mod.json`：

```json
{ "version": "0.1.0", "place": "none", "title": "Repo Panel" }
```

**Step 2: 写失败的测试**

`tests/git-changes.test.mjs`：

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_BASES,
  EMPTY_TREE,
  MAX_FILES,
  baseCandidates,
  collectChanges,
  markOf,
  mergeStatus,
  parseNameStatus,
  parseNumstat,
  parsePaths,
  parsePorcelain,
} from "../mods/repo-panel/lib/git-changes.js";

const NUL = "\0";

test("upstream comes first, then the default bases", () => {
  assert.deepEqual(baseCandidates("origin/feat"), ["origin/feat", ...DEFAULT_BASES]);
  assert.deepEqual(baseCandidates(null), DEFAULT_BASES);
});

test("name-status lists plain changes and renames", () => {
  const text = ["M", "keep.txt", "R100", "old.txt", "new.txt", "D", "gone.txt", ""].join(NUL);
  assert.deepEqual(parseNameStatus(text), [
    { status: "M", path: "keep.txt", oldPath: null },
    { status: "R", path: "new.txt", oldPath: "old.txt" },
    { status: "D", path: "gone.txt", oldPath: null },
  ]);
});

test("z-separated paths drop empty fields", () => {
  assert.deepEqual(parsePaths(`a.txt${NUL}dir/b.txt${NUL}`), ["a.txt", "dir/b.txt"]);
  assert.deepEqual(parsePaths(""), []);
});

test("numstat maps paths to line counts and handles renames and binaries", () => {
  const text = ["1\t2\tkeep.txt", "3\t0\t", "old.txt", "new.txt", "-\t-\tlogo.png", ""].join(NUL);
  const stats = parseNumstat(text);
  assert.deepEqual(stats.get("keep.txt"), { add: 3, del: 2, binary: false });
  assert.deepEqual(stats.get("new.txt"), { add: 3, del: 0, binary: false });
  assert.deepEqual(stats.get("logo.png"), { add: 0, del: 0, binary: true });
  assert.equal(stats.has("old.txt"), false);
});

test("porcelain maps every path to its xy code", () => {
  const text = [" M keep.txt", "?? a/new.txt", "A  staged.txt", "UU both.txt", ""].join(NUL);
  const marks = parsePorcelain(text);
  assert.equal(marks.get("keep.txt"), " M");
  assert.equal(marks.get("a/new.txt"), "??");
  assert.equal(marks.get("both.txt"), "UU");
  assert.equal(marks.size, 4);
});

test("xy codes collapse to one mark letter", () => {
  assert.equal(markOf("??"), "A");
  assert.equal(markOf(" M"), "M");
  assert.equal(markOf("MM"), "M");
  assert.equal(markOf("AM"), "A");
  assert.equal(markOf(" D"), "D");
  assert.equal(markOf("UU"), "U");
  assert.equal(markOf("AA"), "U");
  assert.equal(markOf("DD"), "U");
});

test("the heavier status wins", () => {
  assert.equal(mergeStatus("M", "D"), "D");
  assert.equal(mergeStatus("A", "M"), "A");
  assert.equal(mergeStatus("R", "?"), "?");
  assert.equal(mergeStatus("M", "U"), "U");
  assert.equal(mergeStatus("M", null), "M");
  assert.equal(mergeStatus(null, "M"), "M");
});

test("changes merge tracked diffs, untracked files and stats", () => {
  const names = ["M", "keep.txt", "R100", "old.txt", "new.txt", ""].join(NUL);
  const untracked = ["a/new.txt", ""].join(NUL);
  const stats = ["1\t2\tkeep.txt", "3\t0\t", "old.txt", "new.txt", ""].join(NUL);
  const { files, limited } = collectChanges({ nameStatus: names, untracked, numstat: stats });
  assert.equal(limited, false);
  assert.deepEqual(files, [
    { path: "a/new.txt", oldPath: null, status: "?", add: 0, del: 0, binary: false },
    { path: "keep.txt", oldPath: null, status: "M", add: 1, del: 2, binary: false },
    { path: "new.txt", oldPath: "old.txt", status: "R", add: 3, del: 0, binary: false },
  ]);
});

test("a path in both lists keeps the heavier status", () => {
  const names = ["D", "x.txt", ""].join(NUL);
  const { files } = collectChanges({ nameStatus: names, untracked: `x.txt${NUL}` });
  assert.equal(files[0].status, "D");
});

test("the file list is capped", () => {
  const names = Array.from({ length: MAX_FILES + 1 }, (_, i) => `M${NUL}f${i}.txt${NUL}`).join("");
  const { files, limited } = collectChanges({ nameStatus: names });
  assert.equal(files.length, MAX_FILES);
  assert.equal(limited, true);
  assert.equal(EMPTY_TREE.length, 40);
});
```

**Step 3: 运行确认失败**

Run: `cd /Users/wangshuxin05/Desktop/study/github/tree-agent-tools/herdr-mods/repo-panel && node --test tests/git-changes.test.mjs`
Expected: FAIL，`Cannot find module .../lib/git-changes.js`。

**Step 4: 实现**

`mods/repo-panel/lib/git-changes.js`：

```js
export const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];
export const MAX_FILES = 2000;
export const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
export const DEFAULT_BASES = ["origin/HEAD", "origin/main", "origin/master", "main", "master", "develop"];

const RANK = { U: 5, D: 4, A: 3, "?": 3, R: 2, M: 1, T: 1 };

export function baseCandidates(upstream) {
  return [...(upstream ? [upstream] : []), ...DEFAULT_BASES];
}

export function parseNameStatus(text) {
  const fields = String(text ?? "").split("\0");
  const out = [];
  for (let i = 0; i + 1 < fields.length; ) {
    const status = fields[i][0];
    if (status === "R" || status === "C") {
      if (i + 2 >= fields.length) break;
      out.push({ status, path: fields[i + 2], oldPath: fields[i + 1] });
      i += 3;
    } else {
      out.push({ status, path: fields[i + 1], oldPath: null });
      i += 2;
    }
  }
  return out;
}

export function parsePaths(text) {
  return String(text ?? "").split("\0").filter(Boolean);
}

export function parseNumstat(text) {
  const fields = String(text ?? "").split("\0");
  const out = new Map();
  for (let i = 0; i < fields.length; ) {
    const match = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(fields[i]);
    if (!match) {
      i += 1;
      continue;
    }
    const stat = { add: Number(match[1]) || 0, del: Number(match[2]) || 0, binary: match[1] === "-" };
    if (match[3] === "") {
      if (i + 2 >= fields.length) break;
      out.set(fields[i + 2], stat);
      i += 3;
    } else {
      out.set(match[3], stat);
      i += 1;
    }
  }
  return out;
}

export function parsePorcelain(text) {
  const out = new Map();
  for (const entry of String(text ?? "").split("\0")) {
    if (entry.length > 3) out.set(entry.slice(3), entry.slice(0, 2));
  }
  return out;
}

export function markOf(xy) {
  if (xy === "??") return "A";
  if (xy.includes("U") || xy === "AA" || xy === "DD") return "U";
  if (xy.includes("D")) return "D";
  if (xy.includes("A") || xy.includes("?")) return "A";
  return "M";
}

export function mergeStatus(a, b) {
  if (!a) return b;
  if (!b) return a;
  return (RANK[b] ?? 0) > (RANK[a] ?? 0) ? b : a;
}

export function collectChanges({ nameStatus, untracked = "", numstat = "", limit = MAX_FILES }) {
  const byPath = new Map();
  for (const entry of parseNameStatus(nameStatus)) byPath.set(entry.path, { ...entry });
  for (const path of parsePaths(untracked)) {
    const existing = byPath.get(path);
    if (existing) existing.status = mergeStatus(existing.status, "?");
    else byPath.set(path, { status: "?", path, oldPath: null });
  }
  const stats = parseNumstat(numstat);
  const files = [...byPath.values()]
    .sort((a, b) => a.path.localeCompare(b.path))
    .map((file) => {
      const stat = stats.get(file.path);
      return {
        path: file.path,
        oldPath: file.oldPath,
        status: file.status,
        add: stat?.binary ? 0 : (stat?.add ?? 0),
        del: stat?.binary ? 0 : (stat?.del ?? 0),
        binary: Boolean(stat?.binary),
      };
    });
  return { files: files.slice(0, limit), limited: files.length > limit };
}
```

**Step 5: 运行确认通过**

Run: `node --test tests/git-changes.test.mjs`
Expected: 10 个 test 全部 `pass`。

**Step 6: Commit**

```bash
cd /Users/wangshuxin05/Desktop/study/github/tree-agent-tools
git add herdr-mods/repo-panel
git commit -m "feat(herdr): parse branch changes for the repo panel"
```

---

### Task 2: `lib/tree.js`

**Files:**
- Create: `mods/repo-panel/lib/tree.js`
- Test: `tests/tree.test.mjs`

**Step 1: 写失败的测试**

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTree, treeRows } from "../mods/repo-panel/lib/tree.js";

const file = (path, extra = {}) => ({ path, oldPath: null, status: "M", add: 1, del: 0, binary: false, ...extra });
const paths = (rows) => rows.map((row) => row.node.path);

test("only folders on the way to a changed file remain", () => {
  const root = buildTree([file("a/b/c.txt"), file("top.txt")]);
  assert.deepEqual(
    root.children.map((child) => [child.name, child.dir]),
    [["a", true], ["top.txt", false]],
  );
  assert.deepEqual(root.children[0].children.map((child) => child.name), ["b"]);
  assert.equal(root.children[0].children[0].children[0].name, "c.txt");
});

test("folders come first and siblings are sorted by name", () => {
  const root = buildTree([file("z.txt"), file("b/y.txt"), file("a.txt")]);
  assert.deepEqual(paths(treeRows(root)), ["b", "a.txt", "z.txt", "b/y.txt"]);
});

test("folders total the files and lines under them", () => {
  const root = buildTree([file("a/x.txt", { add: 3, del: 1 }), file("a/b/y.txt", { add: 2, del: 4 }), file("top.txt")]);
  const a = root.children[0];
  assert.equal(a.count, 2);
  assert.equal(a.add, 5);
  assert.equal(a.del, 5);
  assert.equal(root.count, 3);
});

test("a folded folder hides its subtree", () => {
  const root = buildTree([file("a/x.txt"), file("a/b/y.txt"), file("top.txt")]);
  const folded = new Set(["a"]);
  assert.deepEqual(paths(treeRows(root, folded)), ["a", "top.txt"]);
  const inner = new Set(["a/b"]);
  assert.deepEqual(paths(treeRows(root, inner)), ["a", "a/x.txt", "a/b", "top.txt"]);
});

test("depth follows the visible rows", () => {
  const root = buildTree([file("a/b/c.txt")]);
  assert.deepEqual(treeRows(root).map((row) => row.depth), [0, 1, 2]);
});

test("an empty list gives an empty tree", () => {
  const root = buildTree([]);
  assert.deepEqual(treeRows(root), []);
  assert.equal(root.count, 0);
});
```

注意 Task 1 里 `collectChanges` 的排序测试：`a/new.txt` 排在 `keep.txt` 前面（`localeCompare` 下 `/` 排在 `.` 之后于 `a` 与 `k` 之间）。如果本机 `localeCompare` 结果不同，按实际顺序修正两处测试，不要改实现。

**Step 2: 运行确认失败**

Run: `node --test tests/tree.test.mjs`
Expected: FAIL，`Cannot find module .../lib/tree.js`。

**Step 3: 实现**

```js
export function buildTree(files) {
  const dir = (name, path) => ({ name, path, dir: true, children: [], count: 0, add: 0, del: 0 });
  const root = dir("", "");
  const dirs = new Map([["", root]]);
  const dirAt = (path) => {
    const found = dirs.get(path);
    if (found) return found;
    const slash = path.lastIndexOf("/");
    const parent = dirAt(slash < 0 ? "" : path.slice(0, slash));
    const node = dir(path.slice(slash + 1), path);
    parent.children.push(node);
    dirs.set(path, node);
    return node;
  };
  for (const file of files) {
    const slash = file.path.lastIndexOf("/");
    const parent = dirAt(slash < 0 ? "" : file.path.slice(0, slash));
    parent.children.push({ ...file, name: file.path.slice(slash + 1), dir: false });
  }
  const sort = (node) => {
    node.children.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
    for (const child of node.children) if (child.dir) sort(child);
  };
  const total = (node) => {
    for (const child of node.children) {
      if (child.dir) total(child);
      node.count += child.dir ? child.count : 1;
      node.add += child.add ?? 0;
      node.del += child.del ?? 0;
    }
  };
  sort(root);
  total(root);
  return root;
}

export function treeRows(root, collapsed = new Set()) {
  const rows = [];
  const walk = (node, depth) => {
    for (const child of node.children) {
      rows.push({ node: child, depth });
      if (child.dir && !collapsed.has(child.path)) walk(child, depth + 1);
    }
  };
  walk(root, 0);
  return rows;
}
```

**Step 4: 运行确认通过**

Run: `node --test tests/tree.test.mjs`
Expected: 6 个 test 全部 `pass`。

**Step 5: Commit**

```bash
git add herdr-mods/repo-panel
git commit -m "feat(herdr): build a compact tree of changed files"
```

---

### Task 3: `lib/links.js` 与 `lib/location.js`

**Files:**
- Create: `mods/repo-panel/lib/links.js`
- Create: `mods/repo-panel/lib/location.js`
- Test: `tests/links.test.mjs`

**Step 1: 写失败的测试**

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveLink } from "../mods/repo-panel/lib/links.js";
import { locate, locationKey } from "../mods/repo-panel/lib/location.js";

test("web and in-page links are not files", () => {
  assert.deepEqual(resolveLink("https://example.com/a", "docs/x.md"), { kind: "web" });
  assert.deepEqual(resolveLink("mailto:a@b.c", "docs/x.md"), { kind: "web" });
  assert.deepEqual(resolveLink("#section", "docs/x.md"), { kind: "skip" });
  assert.deepEqual(resolveLink("", "docs/x.md"), { kind: "skip" });
});

test("relative links resolve against the linking file", () => {
  assert.deepEqual(resolveLink("b.md", "docs/x.md"), { kind: "file", path: "docs/b.md" });
  assert.deepEqual(resolveLink("../README.md#install", "docs/x.md"), { kind: "file", path: "README.md" });
  assert.deepEqual(resolveLink("/docs/x.md", "a/b.md"), { kind: "file", path: "docs/x.md" });
  assert.deepEqual(resolveLink("./c/d.md?q=1", "docs/x.md"), { kind: "file", path: "docs/c/d.md" });
});

test("links that leave the repository are refused", () => {
  assert.deepEqual(resolveLink("../../etc/passwd", "docs/x.md"), { kind: "skip" });
  assert.deepEqual(resolveLink("..", "docs/x.md"), { kind: "skip" });
});

test("the location follows the focused pane's folder", () => {
  const spaces = [{ id: "s1", active: true, folder: "/space", machine: null }];
  const panes = [{ pane: "p1", cwd: "/pane" }];
  assert.deepEqual(locate({ spaces, panes, focused: { pane: "p1" } }), { cwd: "/pane", on: null });
  assert.deepEqual(locate({ spaces, panes, focused: { pane: null, terminal: "t1", cwd: "/term" } }), { cwd: "/term", on: null });
  assert.deepEqual(locate({ spaces, panes, focused: { pane: null, terminal: "vps/t1", cwd: "/term" } }), { cwd: "/term", on: "vps" });
  assert.deepEqual(locate({ spaces, panes, focused: null }), { cwd: "/space", on: null });
  assert.notEqual(locationKey({ cwd: "/a", on: null }), locationKey({ cwd: "/b", on: null }));
});
```

**Step 2: 运行确认失败**

Run: `node --test tests/links.test.mjs`
Expected: FAIL，`Cannot find module .../lib/links.js`。

**Step 3: 实现**

`mods/repo-panel/lib/links.js`：

```js
const EXTERNAL = /^(https?:|mailto:|ssh:|git:)/i;

export function resolveLink(href, fromPath) {
  const raw = String(href ?? "").trim();
  if (!raw || raw.startsWith("#")) return { kind: "skip" };
  if (EXTERNAL.test(raw)) return { kind: "web" };
  const target = raw.split("#")[0].split("?")[0];
  if (!target) return { kind: "skip" };
  const parts = target.startsWith("/") ? [] : fromPath.split("/").slice(0, -1);
  for (const part of target.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!parts.length) return { kind: "skip" };
      parts.pop();
      continue;
    }
    try {
      parts.push(decodeURIComponent(part));
    } catch {
      parts.push(part);
    }
  }
  return parts.length ? { kind: "file", path: parts.join("/") } : { kind: "skip" };
}
```

`mods/repo-panel/lib/location.js`：

```js
export function locate({ spaces, panes, focused }) {
  const space = spaces.find((candidate) => candidate.active);
  const pane = focused?.pane ? panes.find((candidate) => candidate.pane === focused.pane) : null;
  const remote = focused && focused.terminal?.includes("/") ? focused.terminal.split("/")[0] : null;
  const on = focused?.pane === null ? remote : (space?.machine ?? null);
  return { cwd: pane?.cwd || focused?.cwd || space?.folder || null, on };
}

export function locationKey(location) {
  return JSON.stringify(location);
}
```

**Step 4: 运行确认通过**

Run: `node --test tests/links.test.mjs`
Expected: 4 个 test 全部 `pass`。

**Step 5: Commit**

```bash
git add herdr-mods/repo-panel
git commit -m "feat(herdr): resolve markdown links and the focused folder"
```

---

### Task 4: `tools/build-layout.mjs`

**Files:**
- Create: `tools/build-layout.mjs`
- Test: `tests/build-layout.test.mjs`

**Step 1: 写失败的测试**

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildLayout } from "../tools/build-layout.mjs";

const layout = () => ({
  id: "root",
  type: "row",
  children: [
    { id: "sidebar", type: "column", children: [{ id: "requirements", content: { mod: "multi-repo-sidebar" } }] },
    { id: "panel", type: "column", hidden: true, children: [{ id: "panel-body", type: "stack", children: [
      { id: "files", type: "block", content: { mod: "files" } },
      { id: "changes", type: "block", content: { mod: "changes" } },
    ] }] },
  ],
});

test("the panel blocks point at the repo panel", () => {
  const body = buildLayout(layout()).children[1].children[0];
  assert.deepEqual(body.children[0].content, { mod: "repo-panel", props: { tab: "files" } });
  assert.deepEqual(body.children[1].content, { mod: "repo-panel", props: { tab: "changes" } });
});

test("everything else is kept as it was", () => {
  const source = layout();
  const out = buildLayout(source);
  assert.deepEqual(out.children[0], source.children[0]);
  assert.equal(out.children[1].hidden, true);
  assert.deepEqual(source.children[1].children[0].children[0].content, { mod: "files" });
});

test("a layout without the panel stack is refused", () => {
  assert.throws(() => buildLayout({ id: "root", children: [] }), /panel-body/);
  assert.throws(() => buildLayout({ id: "root", children: [{ id: "panel-body", children: [{ id: "other" }] }] }), /files|changes/);
});
```

**Step 2: 运行确认失败**

Run: `node --test tests/build-layout.test.mjs`
Expected: FAIL，`Cannot find module .../tools/build-layout.mjs`。

**Step 3: 实现**

```js
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const TABS = { files: "files", changes: "changes" };

export function buildLayout(source) {
  const layout = structuredClone(source);
  const find = (node, id) => {
    if (node?.id === id) return node;
    for (const child of node?.children ?? []) {
      const hit = find(child, id);
      if (hit) return hit;
    }
    return null;
  };
  const body = find(layout, "panel-body");
  if (!body?.children?.length) throw new Error("layout has no panel-body stack");
  let replaced = 0;
  for (const child of body.children) {
    if (!TABS[child.id]) continue;
    child.content = { mod: "repo-panel", props: { tab: TABS[child.id] } };
    replaced += 1;
  }
  if (!replaced) throw new Error("panel-body has no files or changes block");
  return layout;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) {
    console.error("usage: node tools/build-layout.mjs <source layout.json> <output layout.json>");
    process.exit(2);
  }
  const layout = buildLayout(JSON.parse(await readFile(input, "utf8")));
  await writeFile(output, `${JSON.stringify(layout, null, 2)}\n`);
}
```

**Step 4: 运行确认通过，并跑一次全部测试**

Run: `node --test tests/*.test.mjs`
Expected: 全部 `pass`，`fail 0`。

**Step 5: Commit**

```bash
git add herdr-mods/repo-panel
git commit -m "feat(herdr): generate a layout that mounts the repo panel"
```

---

### Task 5: `main.js` 骨架与 Files 视图

从这一步起没有自动化测试：Herdr 的 View 只能在 Herdr 里运行。每一步都用 `herdr-app check` 做静态检查，Task 10 在 Herdr 里手测。`directory()`、`watch()`、刷新节奏移植自 Herdr 内置 `files` mod（`~/.config/herdr-app/mods/files/main.js`），保持相同行为。

**Files:**
- Create: `mods/repo-panel/main.js`
- Create: `mods/repo-panel/icons/{folder,file,chevron-down,chevron-right}.svg`

**Step 1: 复制图标**

```bash
cd /Users/wangshuxin05/Desktop/study/github/tree-agent-tools/herdr-mods
cp multi-repo-sidebar/mods/multi-repo-sidebar/icons/{folder,chevron-down,chevron-right}.svg repo-panel/mods/repo-panel/icons/
```

`repo-panel/mods/repo-panel/icons/file.svg`（Lucide `file`）：

```xml
<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/></svg>
```

**Step 2: 写 `main.js`**

```js
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Scrollbar } from "gpui-base";
import {
  checking,
  exec,
  focused,
  panes,
  readTextFile,
  settings,
  shared,
  spaces,
  theme,
  watchFolder,
  window,
} from "herdr";
import { READ, markOf, parsePorcelain } from "./lib/git-changes.js";
import { locate, locationKey } from "./lib/location.js";

const BASE_KEY = "repo-panel.base";
const PER_FOLDER = 500;
const TOTAL = 5000;
const ICON = (name, size, color) => svg(`mods/repo-panel/icons/${name}.svg`).size(size).flex_none().text_color(color);
const baseName = (path) => (path ? path.split(/[\\/]/).pop() : "");

async function directory(path, on) {
  const windowsDirectory = async () => {
    const r = await exec("powershell", ["-NoProfile", "-Command", "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); & { param($p) @(Get-ChildItem -LiteralPath $p -Force -ErrorAction Stop | Where-Object Name -ne '.git' | Select-Object -First 501 | ForEach-Object { @{ name=$_.Name; dir=($_.PSIsContainer -and (-not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -or -not $_.LinkType -or ($_.Target -and [IO.Directory]::Exists(([IO.Path]::Combine([IO.Path]::GetDirectoryName($_.FullName), $_.Target[0])))))) } }) | ConvertTo-Json -Compress } '" + path.replace(/['‘’‚‛]/g, "$&$&") + "'"], { on });
    if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
    const result = JSON.parse(r.stdout || "[]");
    return Array.isArray(result) ? result : [result];
  };
  if (!on && window()?.platform === "windows") return windowsDirectory();
  const script = 'n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ]; then kind=d; else kind=f; fi; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$1"';
  let r;
  try {
    r = await exec("sh", ["-c", script, "files", path], { on });
  } catch (e) {
    if (on && String(e).includes("cannot start sh: program not found")) return windowsDirectory();
    throw e;
  }
  if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
  const fields = r.stdout.split("\0");
  const out = [];
  for (let i = 0; i + 1 < fields.length; i += 2) out.push({ name: fields[i + 1], dir: fields[i] === "d" });
  return out;
}

export default class RepoPanel extends View {
  init(_props, cx) {
    this.tab = "files";
    this.saved = new Map();
    this.entries = new Map();
    this.folders = new Set();
    this.pending = new Set();
    this.marks = new Map();
    this.loading = false;
    this.windowActive = window()?.active;
    if (checking()) return;
    this.refresh(cx);
    cx.timer.every(500, (cx) => this.refreshIfDue(cx));
  }

  key() {
    return locationKey(locate({ spaces: spaces(), panes: panes(), focused: focused() }));
  }

  current(context) {
    return this.context === context && this.key() === context.key;
  }

  refreshIfDue(cx) {
    const active = window()?.active !== false;
    const context = this.context;
    const refocused = active && this.windowActive === false;
    this.windowActive = active;
    if (!context) return;
    if (refocused && (context.dirtyAt || !context.watch)) context.catchUp = true;
    if (!active || this.loading) return;
    const now = Date.now();
    if (context.catchUp || (context.dirtyAt && now >= context.watchAt) || now >= context.pollAt) this.refresh(cx);
  }

  watch(root, context, cx) {
    if (context.on || context.watch?.root === root) return;
    context.watch?.pending?.cancel();
    const watch = { root };
    context.watch = watch;
    cx.spawn(async (cx) => {
      try {
        while (this.context === context && context.watch === watch) {
          watch.pending = watchFolder(root);
          const paths = await watch.pending;
          if (paths.length && context.watch === watch && this.current(context)) {
            context.dirtyAt = Date.now() + 1;
            this.refreshIfDue(cx);
          }
        }
      } catch {
        if (context.watch === watch) context.watch = null;
      }
    });
  }

  async loadFolder(path, context) {
    const entries = await directory(path ? `${context.cwd}/${path}` : context.cwd, context.on);
    if (!this.current(context) || (path && !this.folders.has(path))) return;
    const used = [...this.entries.entries()].filter(([p]) => p !== path).reduce((n, [, e]) => n + e.length, 0);
    this.entries.set(path, entries.slice(0, Math.max(0, Math.min(PER_FOLDER, TOTAL - used))).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name)));
    if (entries.length > PER_FOLDER || used + entries.length > TOTAL) this.limited = true;
  }

  async repoRoot(context) {
    const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd: context.cwd, on: context.on }).catch(() => null);
    return top?.code === 0 ? top.stdout.trim() : null;
  }

  async readMarks(root, context) {
    const r = await exec("git", [...READ, "status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames"], { cwd: root, on: context.on });
    if (r.code !== 0) throw new Error(r.stderr);
    const marks = new Map();
    for (const [path, xy] of parsePorcelain(r.stdout)) marks.set(path, markOf(xy));
    return marks;
  }

  refresh(cx, force = false) {
    const next = this.key();
    const visiting = next !== this.context?.key;
    if (visiting) {
      const saved = this.saved.get(next);
      this.context?.watch?.pending?.cancel();
      this.context = { key: next, ...locate({ spaces: spaces(), panes: panes(), focused: focused() }), dirtyAt: 0 };
      this.entries = new Map();
      this.folders = new Set(saved ?? []);
      this.pending = new Set();
      this.marks = new Map();
      this.root = null;
      this.error = null;
      this.limited = false;
      this.loading = false;
    }
    const context = this.context;
    const now = Date.now();
    if (!context.cwd) {
      context.catchUp = false;
      context.dirtyAt = 0;
      context.pollAt = now + 10000;
      return;
    }
    if (this.loading) return;
    if (force || (context.catchUp && !context.dirtyAt)) context.dirtyAt = now + 1;
    context.catchUp = false;
    context.pollAt = context.watchAt = now + 10000;
    const started = now;
    this.loading = true;
    this.limited = false;
    cx.spawn(async (cx) => {
      try {
        const root = await this.repoRoot(context);
        if (!this.current(context)) return;
        this.root = root;
        if (root) {
          this.watch(root, context, cx);
          const marks = await this.readMarks(root, context);
          if (!this.current(context)) return;
          this.marks = marks;
        } else {
          this.marks = new Map();
        }
        for (const path of ["", ...this.folders]) {
          if (!this.current(context)) return;
          await this.loadFolder(path, context);
        }
        if (!this.current(context)) return;
        this.error = null;
        if (context.dirtyAt <= started) context.dirtyAt = 0;
      } catch (e) {
        if (this.current(context)) this.error = String(e);
      } finally {
        if (this.context === context) this.loading = false;
        cx.notify();
      }
    });
  }

  toggle(path, cx) {
    if (this.folders.has(path)) {
      for (const folder of [...this.folders]) {
        if (folder === path || folder.startsWith(path + "/")) {
          this.folders.delete(folder);
          this.entries.delete(folder);
        }
      }
    } else {
      this.folders.add(path);
      if (!this.entries.has(path) && !this.pending.has(path)) {
        const context = this.context;
        this.pending.add(path);
        cx.spawn(async (cx) => {
          try {
            await this.loadFolder(path, context);
          } catch (e) {
            if (this.current(context)) this.error = String(e);
          } finally {
            if (this.context === context) this.pending.delete(path);
            cx.notify();
          }
        });
      }
    }
    cx.notify();
  }

  rows(prefix, depth, out, t) {
    if (out.length >= TOTAL || depth > 40) return out;
    for (const entry of this.entries.get(prefix) ?? []) {
      if (out.length >= TOTAL) break;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      const open = this.folders.has(path);
      const mark = this.marks.get(path);
      out.push(
        h_flex()
          .id(`repo-panel-file-${path}`)
          .h(26)
          .flex_none()
          .pl(8 + depth * 14)
          .pr(8)
          .gap(6)
          .items_center()
          .rounded(6)
          .cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => (entry.dir ? this.toggle(path, cx) : this.openFile(path, null, cx)))
          .when(entry.dir, (el) => el.child(ICON(open ? "chevron-down" : "chevron-right", 12, t.dim)))
          .when(!entry.dir, (el) => el.child(div().w(12).flex_none()))
          .child(ICON(entry.dir ? "folder" : "file", 14, t.muted))
          .child(div().flex_1().min_w(0).truncate().child(entry.name))
          .when(Boolean(mark), (el) => el.child(div().text_size(11).text_color(this.markColor(mark, t)).child(mark))),
      );
      if (entry.dir && open) this.rows(path, depth + 1, out, t);
    }
    return out;
  }

  markColor(mark, t) {
    return mark === "A" ? t.ansi2 : mark === "D" || mark === "U" ? t.ansi1 : t.blocked;
  }

  header(t) {
    return h_flex()
      .h(42)
      .flex_none()
      .px(14)
      .gap(8)
      .items_center()
      .border_b(1)
      .border_color(t.border)
      .child(div().font_semibold().child("Files"))
      .child(
        div()
          .flex_1()
          .min_w(0)
          .truncate()
          .text_right()
          .text_size(12)
          .text_color(t.dim)
          .child(this.context?.cwd ? baseName(this.context.cwd) : ""),
      );
  }

  render(cx) {
    if (this.key() !== this.context?.key) this.refresh(cx);
    else this.refreshIfDue(cx);
    const t = theme();
    return v_flex()
      .id("repo-panel")
      .size_full()
      .min_h(0)
      .rounded(10)
      .overflow_hidden()
      .bg(t.background)
      .border_1()
      .border_color(t.border)
      .text_color(t.foreground)
      .text_size(13)
      .child(this.header(t))
      .child(
        v_flex()
          .id("repo-panel-tree")
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .p(6)
          .children(this.rows("", 0, [], t))
          .when(
            Boolean(this.error) || !this.entries.get("")?.length,
            (el) =>
              el.child(
                div()
                  .p(8)
                  .text_size(12)
                  .text_color(t.dim)
                  .child(this.error || (this.loading ? "加载中…" : this.context?.cwd ? "没有文件" : "没有目录")),
              ),
          )
          .when(this.limited, (el) => el.child(div().p(8).text_size(11).text_color(t.dim).child("每个目录最多 500 项，共 5,000 项"))),
      );
  }
}
```

`this.openFile` 在 Task 7 实现；此刻它会抛 `TypeError`，所以先加一个占位方法，Task 7 替换：

```js
  openFile() {}
```

**Step 3: 静态检查**

Run: `herdr-app check mods/repo-panel`（在 `herdr-mods/repo-panel/` 下）
Expected: `check passed`。报错就按提示修；常见问题是 `herdr-app check` 在 mod 目录里生成 `gpui-kit.d.ts` / `jsconfig.json`，这两个文件要在 Step 4 之前删掉，不要提交。

**Step 4: Commit**

```bash
cd /Users/wangshuxin05/Desktop/study/github/tree-agent-tools
rm -f herdr-mods/repo-panel/mods/repo-panel/{gpui-kit.d.ts,jsconfig.json}
git add herdr-mods/repo-panel
git commit -m "feat(herdr): browse the focused folder in the repo panel"
```

---

### Task 6: Changes 视图

**Files:**
- Modify: `mods/repo-panel/main.js`
- Modify: `mods/repo-panel/mod.json`（无变化，仅确认 `place: "none"`）

**Step 1: 引入依赖**

`import { v_flex, h_flex, Scrollbar } from "gpui-base";` 改为 `import { v_flex, h_flex, ScrollHandle } from "gpui-base";`。

`import { READ, markOf, parsePorcelain } from "./lib/git-changes.js";` 改为：

```js
import { EMPTY_TREE, MAX_FILES, READ, baseCandidates, collectChanges, markOf, parsePorcelain } from "./lib/git-changes.js";
import { buildTree, treeRows } from "./lib/tree.js";
```

**Step 2: `init` 识别视图**

把 `this.tab = "files";` 改为：

```js
    this.tab = "files";
    this.changes = {};
    this.folded = new Set();
    this.revealed = null;
    this.scroll = ScrollHandle.new();
```

Task 8 会在这里加 `panel: "base"` 分支。

`herdr` 的 import 里加 `setShared`（`resolveBase` 在基线 ref 失效时清除 override）。

**Step 3: 加基线与变更读取方法**

在 `readMarks` 之后加：

```js
  repoKey(root, on) {
    return JSON.stringify([on ?? null, root]);
  }

  async resolveBase(git, hasHead, override) {
    if (!hasHead) return { ref: EMPTY_TREE, label: "(空仓库)" };
    const exists = async (ref) => (await git(["rev-parse", "--verify", "--quiet", ref]).catch(() => null))?.code === 0;
    const key = this.repoKey(this.root, this.context?.on);
    if (override) {
      if (await exists(override)) return { ref: override, label: override };
      const overrides = shared(BASE_KEY) ?? {};
      delete overrides[key];
      setShared(BASE_KEY, overrides);
    }
    const up = await git(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]).catch(() => null);
    const upstream = up?.code === 0 ? up.stdout.trim() : null;
    for (const ref of baseCandidates(upstream)) {
      if (!(await exists(ref))) continue;
      const fork = await git(["merge-base", "HEAD", ref]).catch(() => null);
      if (fork?.code === 0) return { ref: fork.stdout.trim(), label: ref };
    }
    return { ref: EMPTY_TREE, label: "(空仓库)" };
  }

  async readChanges(root, context) {
    const git = (args) => exec("git", [...READ, ...args], { cwd: root, on: context.on });
    const head = await git(["rev-parse", "--verify", "HEAD"]).catch(() => null);
    if (!this.current(context)) return;
    const sha = head?.code === 0 ? head.stdout.trim() : "";
    const override = (shared(BASE_KEY) ?? {})[this.repoKey(root, context.on)] ?? null;
    const stamp = JSON.stringify([sha, override]);
    if (this.changes.stamp !== stamp) {
      const base = await this.resolveBase(git, Boolean(sha), override);
      if (!this.current(context)) return;
      this.changes = { ...this.changes, ...base, stamp };
    }
    const [names, untracked, stats] = await Promise.all([
      git(["diff", "--name-status", "-M", "-z", this.changes.ref]),
      git(["ls-files", "--others", "--exclude-standard", "-z"]),
      git(["diff", "--numstat", "-M", "-z", this.changes.ref]),
    ]);
    if (!this.current(context)) return;
    for (const r of [names, untracked, stats]) if (r.code !== 0) throw new Error(r.stderr);
    const { files, limited } = collectChanges({
      nameStatus: names.stdout,
      untracked: untracked.stdout,
      numstat: stats.stdout,
      limit: MAX_FILES,
    });
    this.changes = { ...this.changes, files, limited };
  }
```

**Step 4: `refresh` 里调用它**

`this.tab` 改为从 layout props 读取。`init` 开头：

```js
    this.tab = "changes";
```

（Task 8 再接 `props()`；两份实例分别写死，先验证 Changes 视图本身。）

在 `refresh` 的 spawn 里，`this.marks = marks;` 之后加：

```js
          if (this.tab === "changes") await this.readChanges(root, context);
          if (!this.current(context)) return;
```

`visiting` 分支里加 `this.changes = {};` 和 `this.revealed = null;`。

**Step 5: 渲染变更树**

在 `markColor` 之后加：

```js
  changeRow(row, t) {
    const n = row.node;
    const active = this.opened === n.path;
    const color = (mark) => (mark === "A" || mark === "?" ? t.ansi2 : mark === "D" || mark === "U" ? t.ansi1 : t.blocked);
    return h_flex()
      .id(`repo-panel-change-${n.path}`)
      .h(26)
      .flex_none()
      .pl(8 + row.depth * 14)
      .pr(8)
      .gap(6)
      .items_center()
      .rounded(6)
      .cursor_pointer()
      .when(active, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => (n.dir ? this.fold(n.path, cx) : this.openFile(n.path, n.status === "D" ? "diff" : null, cx)))
      .when(n.dir, (el) => el.child(ICON(this.folded.has(n.path) ? "chevron-right" : "chevron-down", 12, t.dim)))
      .when(!n.dir, (el) => el.child(div().w(12).text_size(11).flex_none().text_color(color(n.status)).child(n.status === "?" ? "A" : n.status)))
      .child(ICON(n.dir ? "folder" : "file", 14, t.muted))
      .child(
        div()
          .flex_1()
          .min_w(0)
          .truncate()
          .child(n.oldPath ? `${baseName(n.oldPath)} → ${n.name}` : n.name),
      )
      .when(n.dir, (el) => el.child(div().text_size(11).text_color(t.dim).child(String(n.count))))
      .when(!n.dir && n.add > 0, (el) => el.child(div().text_size(11).text_color(t.ansi2).child(`+${n.add}`)))
      .when(!n.dir && n.del > 0, (el) => el.child(div().text_size(11).text_color(t.ansi1).child(`−${n.del}`)))
      .when(!n.dir && this.marks.has(n.path), (el) => el.child(div().size(5).flex_none().rounded_full().bg(t.working)));
  }

  fold(path, cx) {
    if (this.folded.has(path)) this.folded.delete(path);
    else this.folded.add(path);
    cx.notify();
  }

  totals() {
    return (this.changes.files ?? []).reduce(
      (sum, file) => ({ add: sum.add + file.add, del: sum.del + file.del }),
      { add: 0, del: 0 },
    );
  }

  changesHeader(t) {
    const files = this.changes.files ?? [];
    const { add, del } = this.totals();
    return h_flex()
      .h(42)
      .flex_none()
      .px(14)
      .gap(8)
      .items_center()
      .border_b(1)
      .border_color(t.border)
      .child(div().font_semibold().child("Changes"))
      .child(div().text_size(11).text_color(t.muted).child(`${files.length}`))
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(this.changes.label ?? "…"))
      .child(div().text_size(11).text_color(t.ansi2).child(`+${add}`))
      .child(div().text_size(11).text_color(t.ansi1).child(`−${del}`));
  }

  changesTree(t) {
    const root = buildTree(this.changes.files ?? []);
    const rows = treeRows(root, this.folded);
    const context = this.context;
    if (context && this.revealed !== context.key) {
      this.revealed = context.key;
      const prefix = this.root && context.cwd?.startsWith(`${this.root}/`) ? `${context.cwd.slice(this.root.length + 1)}/` : null;
      const index = rows.findIndex((row) => prefix && row.node.path.startsWith(prefix));
      if (index >= 0) this.scroll.scroll_to_item(index);
    }
    return v_flex()
      .id("repo-panel-changes")
      .flex_1()
      .min_h(0)
      .overflow_y_scrollbar()
      .track_scroll(this.scroll)
      .p(6)
      .children(rows.map((row) => this.changeRow(row, t)))
      .when(!rows.length, (el) =>
        el.child(
          div()
            .p(8)
            .text_size(12)
            .text_color(t.dim)
            .child(
              this.error
                ? String(this.error)
                : this.loading
                  ? "加载中…"
                  : this.root
                    ? this.changes.stamp
                      ? "当前分支相对基线没有变更"
                      : ""
                    : "不是 git 仓库",
            ),
        ),
      )
      .when(Boolean(this.changes.limited), (el) =>
        el.child(div().p(8).text_size(11).text_color(t.dim).child(`只显示前 ${MAX_FILES} 个文件`)),
      );
  }
```

`this.opened` 由 Task 7 的 `openFile` 设置；本任务里它一直是 `undefined`，行高亮不出现，正常。

**Step 6: `render` 分流**

```js
  render(cx) {
    if (this.key() !== this.context?.key) this.refresh(cx);
    else this.refreshIfDue(cx);
    const t = theme();
    const body =
      this.tab === "changes"
        ? [this.changesHeader(t), this.changesTree(t)]
        : [this.header(t), this.filesTree(t)];
    return v_flex()
      .id("repo-panel")
      .size_full()
      .min_h(0)
      .rounded(10)
      .overflow_hidden()
      .bg(t.background)
      .border_1()
      .border_color(t.border)
      .text_color(t.foreground)
      .text_size(13)
      .children(body);
  }
```

把原 `render` 里 `.child(v_flex().id("repo-panel-tree")…)` 整段抽成方法 `filesTree(t)`，内容不变，只把 `return` 改为返回那个 `v_flex()`。

**Step 7: 静态检查并提交**

Run: `herdr-app check mods/repo-panel` → `check passed`。

```bash
rm -f herdr-mods/repo-panel/mods/repo-panel/{gpui-kit.d.ts,jsconfig.json}
git add herdr-mods/repo-panel
git commit -m "feat(herdr): list every change on the branch as a tree"
```

---

### Task 7: 预览与 Diff

**Files:**
- Modify: `mods/repo-panel/main.js`

**Step 1: 引入依赖**

```js
import { v_flex, h_flex, Scrollbar, ScrollHandle, TextView, Editor, EditorState, v_virtual_list } from "gpui-base";
```

`herdr` 的 import 里加 `readTextFile`（已在）、`settings`（已在）。`./lib/links.js`：

```js
import { resolveLink } from "./lib/links.js";
```

文件顶部常量之后加：

```js
const TEXT_CAP = 400000;
const DIFF_LINES = 1500;
const DIFF_WIDTH = 4000;
const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html" };
const wideGlyph = /[\p{Ideographic}\p{Emoji_Presentation}\p{Extended_Pictographic}\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\ufe10-\ufe19\ufe30-\ufe6f\uff01-\uff60\uffe0-\uffe6]/gu;
const extOf = (path) => (path.includes(".") ? path.split(".").pop() : "txt");
const isMarkdown = (path) => ["md", "markdown"].includes(extOf(path));
const rowHeight = (size) => Math.ceil(size * 1.8);
const charWidth = (size) => size * 0.64;

function displayColumns(text) {
  let columns = text.length;
  for (const glyph of text.match(wideGlyph) ?? []) if (glyph.length === 1) columns += 1;
  return columns;
}

const untab = (text) => text.replace(/[^\t]*\t/g, (s) => s.slice(0, -1).padEnd(s.length - 1 - ((s.length - 1) % 4) + 4));

function diffRows(lines) {
  let old = 0;
  let next = 0;
  return lines.map((line) => {
    const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (match) {
      old = Number(match[1]);
      next = Number(match[2]);
      return { kind: "@", text: line };
    }
    const kind = line[0];
    if (kind === "-") return { kind, number: old++, text: untab(line.slice(1)) || " " };
    if (kind === "+") return { kind, number: next++, text: untab(line.slice(1)) || " " };
    if (kind === " ") {
      old += 1;
      return { kind, number: next++, text: untab(line.slice(1)) || " " };
    }
    return { kind: "", text: line };
  });
}

function openExternal(url) {
  const platform = window()?.platform;
  if (platform === "windows") exec("cmd", ["/c", "start", "", url]).catch(() => {});
  else exec(platform === "linux" ? "xdg-open" : "open", [url]).catch(() => {});
}
```

**Step 2: 预览状态与方法**

`init` 里加 `this.opened = null; this.preview = null; this.modes = {};`。替换占位的 `openFile`：

```js
  base() {
    return this.tab === "changes" ? this.root : this.context?.cwd;
  }

  modeFor(path) {
    return this.modes[extOf(path)] ?? (this.tab === "files" || isMarkdown(path) ? "preview" : "diff");
  }

  openFile(path, mode, cx) {
    this.preview?.state?.release();
    this.opened = path;
    this.preview = { path, mode: mode ?? this.modeFor(path), text: null, state: null, rows: [], longest: 0, gutter: 4, note: null };
    const context = this.context;
    const base = this.base();
    const on = context?.on;
    cx.spawn(async (cx) => {
      try {
        if (this.preview.mode === "preview") await this.loadPreview(path, base, on, context);
        else await this.loadDiff(path, base, context);
      } catch (e) {
        if (this.preview?.path === path && this.current(context)) this.preview.note = `无法加载：${e}`;
      }
      cx.notify();
    });
    cx.notify();
  }

  closeFile() {
    this.preview?.state?.release();
    this.preview = null;
    this.opened = null;
  }

  async loadPreview(path, base, on, context) {
    const text = await readTextFile(`${base}/${path}`, { on });
    if (this.preview?.path !== path || !this.current(context)) return;
    if (text === null) {
      this.preview.note = "文件不存在或无法读取";
      return;
    }
    if (text.includes("\0")) {
      this.preview.note = "二进制文件，没有文本预览";
      return;
    }
    const body = text.length > TEXT_CAP ? `${text.slice(0, TEXT_CAP)}\n\n… (文件已截断)` : text;
    if (isMarkdown(path)) {
      this.preview.text = body;
      return;
    }
    const t = theme();
    const ext = extOf(path);
    this.preview.state = EditorState.new({
      language: LANG[ext] ?? ext,
      readonly: true,
      value: body,
      syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 },
    });
  }

  async loadDiff(path, base, context) {
    const on = context?.on;
    let lines;
    const changed = this.tab === "changes" ? this.changes.files?.find((file) => file.path === path) : null;
    if (changed?.status === "?") {
      const text = await readTextFile(`${base}/${path}`, { on }).catch(() => null);
      if (text === null || text.includes("\0")) lines = ["二进制文件，没有文本 diff"];
      else {
        const body = text.slice(0, TEXT_CAP).replace(/\n$/, "").split("\n").slice(0, DIFF_LINES);
        lines = [`@@ -0,0 +1,${body.length} @@`, ...body.map((line) => `+${line}`)];
      }
    } else {
      const against = this.tab === "changes" ? [this.changes.ref] : ["HEAD"];
      const r = await exec("git", [...READ, "diff", ...against, "--no-ext-diff", "--no-textconv", "--no-color", "--", path], { cwd: base, on });
      if (r.code !== 0) throw new Error(r.stderr);
      const all = r.stdout.replace(/\n$/, "").split("\n");
      const first = all.findIndex((line) => line.startsWith("@@"));
      if (first < 0) lines = [this.tab === "files" && !this.marks.has(path) ? "没有未提交的改动" : "没有文本 diff"];
      else lines = all.slice(first);
    }
    if (this.preview?.path !== path || !this.current(context)) return;
    const rows = diffRows(lines.slice(0, DIFF_LINES).map((line) => (line.length > DIFF_WIDTH ? `${line.slice(0, DIFF_WIDTH)}… (行已截断)` : line)));
    this.preview.rows = rows;
    this.preview.longest = Math.max(0, ...rows.map((row) => displayColumns(row.text)));
    this.preview.gutter = Math.max(4, String(Math.max(0, ...rows.map((row) => row.number ?? 0))).length);
  }

  followLink(url, cx) {
    const link = resolveLink(url, this.preview?.path ?? "");
    if (link.kind === "file") this.openFile(link.path, "preview", cx);
    else if (link.kind === "web") openExternal(url);
  }

  setMode(mode, cx) {
    if (!this.preview) return;
    this.modes[extOf(this.preview.path)] = mode;
    this.openFile(this.preview.path, mode, cx);
  }
```

`visiting` 分支里加 `this.opened = null; this.preview = null;`（先 `this.preview?.state?.release()`）。

**Step 3: 预览页渲染**

在 `changesTree` 之后加：

```js
  previewHeader(t) {
    const p = this.preview;
    const seg = (mode, label) =>
      div()
        .id(`repo-panel-mode-${mode}`)
        .h(22)
        .px(8)
        .flex()
        .items_center()
        .rounded(6)
        .text_size(11.5)
        .cursor_pointer()
        .when(p.mode === mode, (el) => el.bg(t.selected).text_color(t.foreground))
        .when(p.mode !== mode, (el) => el.text_color(t.dim).hover((s) => s.bg(t.hover)))
        .on_click((_e, cx) => this.setMode(mode, cx))
        .child(label);
    return h_flex()
      .h(42)
      .flex_none()
      .px(14)
      .gap(8)
      .items_center()
      .border_b(1)
      .border_color(t.border)
      .child(
        div()
          .id("repo-panel-back")
          .w(20)
          .cursor_pointer()
          .text_color(t.muted)
          .on_click((_e, cx) => {
            this.closeFile();
            cx.notify();
          })
          .child("←"),
      )
      .child(seg("preview", "预览"))
      .child(seg("diff", "Diff"))
      .child(div().flex_1().min_w(0).truncate().text_right().text_size(12).text_color(t.dim).child(p.path));
  }

  diffRow({ kind, number, text }, t, size) {
    const height = rowHeight(size);
    if (kind === "@") return div().w_full().px(12).h(height).flex_none().truncate().bg(t.raised).text_color(t.dim).child(text);
    return h_flex()
      .w_full()
      .h(height)
      .flex_none()
      .gap(10)
      .when(kind === "+", (el) => el.bg(`${t.ansi2}18`))
      .when(kind === "-", (el) => el.bg(`${t.ansi1}18`))
      .child(div().w(this.preview.gutter * charWidth(size) + 2).flex_none().text_right().text_color(t.dim).child(number === undefined ? "" : String(number)))
      .child(div().flex_1().min_w(0).truncate().child(text));
  }

  previewBody(t) {
    const p = this.preview;
    if (p.note) return div().flex_1().min_h(0).p(12).text_size(12).text_color(t.dim).child(p.note);
    if (p.mode === "preview") {
      const font = settings();
      if (p.text !== null)
        return v_flex()
          .id("repo-panel-markdown")
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .p(14)
          .child(
            TextView.markdown(`repo-panel-md-${p.path}`, p.text)
              .selectable(true)
              .on_link_click((url, cx) => this.followLink(url, cx)),
          );
      if (p.state) return Editor.new(p.state).font_family(font.font_family).text_size(font.font_size).flex_1().min_h(0);
      return div().flex_1().min_h(0).p(12).text_size(12).text_color(t.dim).child("加载中…");
    }
    const font = settings();
    const size = font.font_size;
    const gutter = p.gutter * charWidth(size) + 2;
    return div()
      .flex_1()
      .min_h(0)
      .relative()
      .font_family(font.font_family ?? "JetBrains Mono")
      .text_size(size)
      .child(
        div()
          .id("repo-panel-diff-x")
          .size_full()
          .overflow_x_scrollbar()
          .child(
            div()
              .w_full()
              .min_w(Math.max(300, p.longest * charWidth(size) + gutter + 20))
              .h_full()
              .child(
                v_virtual_list("repo-panel-diff", p.rows.length, rowHeight(size), (i) => String(i), (range) =>
                  p.rows.slice(range.start, range.end).map((row) => this.diffRow(row, t, size)),
                ).size_full(),
              ),
          ),
      )
      .child(Scrollbar.vertical("repo-panel-diff").viewport_from_layout().absolute().inset_0());
  }
```

`render` 改为：

```js
    const body = this.preview
      ? [this.previewHeader(t), this.previewBody(t)]
      : this.tab === "changes"
        ? [this.changesHeader(t), this.changesTree(t)]
        : [this.header(t), this.filesTree(t)];
```

**Step 4: 静态检查并提交**

Run: `herdr-app check mods/repo-panel` → `check passed`。

```bash
rm -f herdr-mods/repo-panel/mods/repo-panel/{gpui-kit.d.ts,jsconfig.json}
git add herdr-mods/repo-panel
git commit -m "feat(herdr): preview markdown and diffs in the repo panel"
```

---

### Task 8: 从 layout props 读视图 + 基线选择弹窗

**Files:**
- Modify: `mods/repo-panel/main.js`

**Step 1: 引入依赖**

`herdr` 的 import 加 `closeOverlay`、`openOverlay`、`props`、`setShared`。

**Step 2: `init` 识别三种身份**

把 `this.tab = "changes";` 改为：

```js
    const panel = props()?.panel;
    this.tab = panel === "base" ? "base" : props()?.tab === "changes" ? "changes" : "files";
    this.basePick = { root: props()?.root ?? null, on: props()?.on ?? null, refs: [], error: null };
    if (this.tab === "base" && !checking()) this.loadRefs(cx);
```

**Step 3: 基线变化触发重算**

`refreshIfDue` 的 `if (!active || this.loading) return;` 之前加：

```js
    if (this.root && this.tab === "changes") {
      const override = (shared(BASE_KEY) ?? {})[this.repoKey(this.root, context.on)] ?? null;
      if (this.changes.override !== undefined && this.changes.override !== override) context.dirtyAt = Date.now() + 1;
    }
```

`readChanges` 里 `this.changes = { ...this.changes, ...base, stamp };` 改为 `this.changes = { ...this.changes, ...base, stamp, override };`。

**Step 4: 弹窗**

```js
  pickBase() {
    openOverlay({
      mod: "repo-panel",
      kind: "popup",
      width: 260,
      height: 320,
      props: { panel: "base", root: this.root, on: this.context?.on ?? null },
    });
  }

  async loadRefs(cx) {
    try {
      const r = await exec("git", ["for-each-ref", "--format=%(refname:short)", "refs/heads", "refs/remotes"], { cwd: this.basePick.root ?? undefined, on: this.basePick.on });
      this.basePick.refs = r.code === 0 ? r.stdout.split("\n").filter(Boolean).slice(0, 200) : [];
      if (r.code !== 0) this.basePick.error = r.stderr;
    } catch (e) {
      this.basePick.error = String(e);
    }
    cx.notify();
  }

  chooseBase(ref) {
    const overrides = shared(BASE_KEY) ?? {};
    const key = this.repoKey(this.basePick.root, this.basePick.on);
    if (ref) overrides[key] = ref;
    else delete overrides[key];
    setShared(BASE_KEY, overrides);
    const id = props()?.overlay;
    if (id) closeOverlay(id);
  }

  basePicker(t) {
    const current = (shared(BASE_KEY) ?? {})[this.repoKey(this.basePick.root, this.basePick.on)] ?? null;
    const item = (id, label, on) =>
      h_flex()
        .id(id)
        .h(30)
        .px(8)
        .gap(8)
        .items_center()
        .rounded(7)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click(on)
        .child(div().flex_1().min_w(0).truncate().child(label))
        .when(label === (current ?? "自动检测"), (el) => el.child(div().text_color(t.accent).child("✓")));
    return v_flex()
      .id("repo-panel-base")
      .size_full()
      .p(6)
      .bg(t.popover)
      .text_color(t.foreground)
      .text_size(12.5)
      .child(div().px(8).pt(4).pb(6).text_size(11).text_color(t.dim).child("对比基线"))
      .child(item("repo-panel-base-auto", "自动检测", () => this.chooseBase(null)))
      .child(
        v_flex()
          .id("repo-panel-base-list")
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .children(this.basePick.refs.map((ref) => item(`repo-panel-base-${ref}`, ref, () => this.chooseBase(ref)))),
      )
      .when(Boolean(this.basePick.error), (el) => el.child(div().px(8).pt(4).text_size(11).text_color(t.ansi1).child(this.basePick.error)));
  }
```

`changesHeader` 里基线名那一段（`.child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(this.changes.label ?? "…"))`）改为可点击：

```js
      .child(
        div()
          .id("repo-panel-base-chip")
          .flex_1()
          .min_w(0)
          .truncate()
          .text_size(11)
          .text_color(t.muted)
          .cursor_pointer()
          .hover((s) => s.text_color(t.foreground))
          .tooltip("对比基线，点击切换")
          .on_click(() => this.pickBase())
          .child(this.changes.label ?? "…"),
      )
```

**Step 5: `render` 分流**

```js
    const t = theme();
    if (this.tab === "base") return this.basePicker(t);
```

`visiting` 分支加 `this.opened = null;` 与预览清理（Task 7 已加）。

**Step 6: 静态检查、全量测试并提交**

Run: `herdr-app check mods/repo-panel && node --test tests/*.test.mjs` → `check passed`，`fail 0`。

```bash
rm -f herdr-mods/repo-panel/mods/repo-panel/{gpui-kit.d.ts,jsconfig.json}
git add herdr-mods/repo-panel
git commit -m "feat(herdr): let the repo panel pick its comparison base"
```

---

### Task 9: 安装脚本、文档与第三方声明

**Files:**
- Create: `sync.sh`
- Create: `mods/repo-panel/THIRD_PARTY.md`
- Create: `README.md`（包内）
- Create: `RECIPE.md`
- Modify: `/Users/wangshuxin05/Desktop/study/github/tree-agent-tools/README.md`

**Step 1: `sync.sh`**

```bash
#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
app_home="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
mod_name="repo-panel"
layout_name="Repo-Panel"
source="$here/mods/$mod_name"
target="$app_home/mods/$mod_name"

mkdir -p "$app_home/mods"
rm -rf "$target"
mkdir -p "$target"
cp -R "$source"/. "$target"/

herdr-app check "$target"

mkdir -p "$app_home/layouts"
current="$(node -e 'try { process.stdout.write(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).layout ?? "main") } catch { process.stdout.write("main") }' "$app_home/shared.json")"
source_layout="$app_home/layouts/$current.json"
if [[ ! -f "$source_layout" ]] || ! grep -q '"panel-body"' "$source_layout"; then
  echo "Layout '$current' has no side panel; building on main instead"
  current="main"
  source_layout="$app_home/layouts/main.json"
fi
node "$here/tools/build-layout.mjs" "$source_layout" "$app_home/layouts/$layout_name.json"

echo "Installed $mod_name in $target"
echo "Installed layout '$layout_name' (built from '$current'; settings card: $layout_name)"
echo
echo "Switch in Herdr: Settings > Look > Layout > $layout_name"
echo "Or run: herdr-app do layout.switch '{\"name\":\"$layout_name\"}'"

if [[ "${1:-}" == "--use" ]]; then
  herdr-app do layout.switch "{\"name\":\"$layout_name\"}"
  echo "Switched to layout '$layout_name'"
fi
```

```bash
chmod +x sync.sh
```

**Step 2: `mods/repo-panel/THIRD_PARTY.md`**

复制 `../multi-repo-sidebar/mods/multi-repo-sidebar/THIRD_PARTY.md` 的全文。

**Step 3: 包内 `README.md`**

简短说明：功能三点（文件浏览、分支变更树、Markdown 预览与 Diff）、安装命令（`./sync.sh`、`./sync.sh --use`）、如何手动接入 layout 的 block 片段、基线自动检测顺序、`node --test tests/*.test.mjs`。英文，与 `multi-repo-sidebar/README.md` 同风格。

**Step 4: `RECIPE.md`**

照 `../multi-repo-sidebar/RECIPE.md` 的章节：`What you see`、`How it behaves`、`Built from`、`Install`、`Data path`、`Watch out`、`Done when`。`Done when` 写 Task 10 的验收清单。重点写进 `Watch out`：

- 只读 git 命令，带 `--no-optional-locks`；`watchFolder` 监听仓库根目录；无网络请求（唯一的外部调用是点 `http(s)` 链接时用系统 `open` / `xdg-open` / `start`）。
- `Repo-Panel.json` 是安装时从当前 layout 生成的，不随包分发；重新安装或换了源 layout 后重跑 `sync.sh`。
- 内置 `tabs` mod 只认 `files` / `changes` 两个 panel id，所以新 mod 复用这两个 id。
- 图标路径含 `mods/repo-panel/`，改文件夹名要同步改 `ICON()`。

**Step 5: 根 README**

在 `## Herdr mods` 下 `### Multi-Repo Sidebar` 之后加 `### Repo Panel` 一节（一两句功能描述 + 安装命令），并把 `## 仓库结构` 的代码块补上 `repo-panel/`（含 `mods/`、`tools/`、`tests/`），`## 开发` 补一行 `cd herdr-mods/repo-panel && node --test tests/*.test.mjs`。

**Step 6: Commit**

```bash
git add herdr-mods/repo-panel README.md
git commit -m "docs(herdr): document and package the repo panel"
```

---

### Task 10: 在 Herdr 里安装并验收

**Step 1: 安装并切换**

```bash
cd /Users/wangshuxin05/Desktop/study/github/tree-agent-tools/herdr-mods/repo-panel
./sync.sh --use
herdr-app status
```

Expected: `check passed`；生成的 layout 基于 `Multi-Repo-Sidebar`；`herdr-app status` 的 `errors` 为 `[]`。

**Step 2: 对照验收清单逐条手测**

在 Herdr 里聚焦一个本仓库的终端，然后：

1. 顶部 **Files** 按钮打开文件树：目录可展开/折叠，文件夹在前；`README.md` 等未提交改动的文件名后带标记。
2. 点击 `docs/plans/2026-12-07-better-files-preview-design.md` → 渲染后的 Markdown，标题、列表、代码块有样式；点击文中的相对链接打开对应文件；`←` 返回。
3. 点击 `lib/tree.js` → 只读源码带语法配色；切到 **Diff** 显示相对 `HEAD` 的改动或「没有未提交的改动」。
4. 顶部 **Changes** 按钮打开变更树：显示 `feat/repo-panel` 相对 `master` 的全部文件，包括已提交的设计文档和未提交的新包文件；目录带文件数；每个文件有 `+N −N`；未提交的文件行尾有小圆点。
5. 基线标签显示 `master`（本分支没有 upstream）；点击它，在弹窗里选 `feat/multi-repo-sidebar-agents-tab`，变更列表随之变化；选「自动检测」恢复。
6. 点击一个已提交的 `.js` 文件 → Diff，行号和红绿底色正确；点击一个未跟踪文件 → 整文件绿色 `+`。
7. 在本仓库执行 `touch herdr-mods/repo-panel/README.md` 之外的一次真实修改（例如改一行测试再改回），几秒内列表自动更新。
8. 切到一个不在 git 仓库里的目录（如 `~`）：Files 正常浏览，Changes 显示「不是 git 仓库」。
9. 切到另一个 space 再切回：展开的目录保持。

任何一条不通过：回到对应任务修，重跑 `node --test tests/*.test.mjs` 与 `herdr-app check`，再测。

**Step 3: 验收通过后清掉安装产物**

```bash
cd /Users/wangshuxin05/Desktop/study/github/tree-agent-tools
git status --short
```

Expected: 工作区干净（`sync.sh` 只写 `~/.config/herdr-app`，不改仓库）。如有 `gpui-kit.d.ts` / `jsconfig.json` 残留在 mod 目录，删除且不提交。
