import { View, div, image, svg } from "gpui-kit";
import {
  Editor,
  EditorState,
  Scrollbar,
  ScrollHandle,
  TextView,
  h_flex,
  v_flex,
  v_virtual_list,
} from "gpui-base";
import {
  DEFAULT_BASES,
  EMPTY_TREE,
  MAX_FILES,
  READ,
  collectChanges,
  markOf,
  parsePorcelain,
} from "./lib/git-changes.js";
import {
  appHome,
  checking,
  closeOverlay,
  exec,
  focused,
  openOverlay,
  panes,
  props,
  readTextFile,
  setShared,
  settings,
  shared,
  spaces,
  theme,
  watchFolder,
  window,
  writeTextFile,
} from "herdr";
import { resolveLink } from "./lib/links.js";
import { locate, locationKey } from "./lib/location.js";
import { diagramId, splitMermaid } from "./lib/mermaid.js";
import { buildTree, treeRows } from "./lib/tree.js";

const BASE_KEY = "repo-panel.base";
const MMDC_KEY = "repo-panel.mmdc";
const PER_FOLDER = 500;
const TOTAL = 5000;
const TEXT_CAP = 400000;
const DIFF_LINES = 1500;
const DIFF_WIDTH = 4000;
const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html" };
const DIAGRAM_DIR = "cache/repo-panel-mermaid";
const DIAGRAM_CONFIG = {
  dark: { htmlLabels: false, theme: "dark", darkMode: true },
  light: { htmlLabels: false, theme: "default" },
};
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const WEB = /^https?:|mailto:/i;
const wideGlyph = /[\p{Ideographic}\p{Emoji_Presentation}\p{Extended_Pictographic}\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\ufe10-\ufe19\ufe30-\ufe6f\uff01-\uff60\uffe0-\uffe6]/gu;
const baseName = (path) => (path ? path.split(/[\\/]/).pop() : "");
const extOf = (path) => (path.includes(".") ? path.split(".").pop() : "txt");
const isMarkdown = (path) => ["md", "markdown"].includes(extOf(path));
const rowHeight = (size) => Math.ceil(size * 1.8);
const charWidth = (size) => size * 0.64;

function icon(name, size, color) {
  return svg(`mods/repo-panel/icons/${name}.svg`).size(size).flex_none().text_color(color);
}

function statusColor(status, t) {
  return status === "A" || status === "?" ? t.ansi2 : status === "D" || status === "U" ? t.ansi1 : t.blocked;
}

function darkTheme(t) {
  const match = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(String(t.background ?? ""));
  if (!match) return true;
  return (0.299 * parseInt(match[1], 16) + 0.587 * parseInt(match[2], 16) + 0.114 * parseInt(match[3], 16)) / 255 < 0.5;
}

function viewBoxOf(svg) {
  const match = /viewBox="([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+)"/.exec(String(svg ?? ""));
  const box = match ? { w: Number(match[3]), h: Number(match[4]) } : { w: 0, h: 0 };
  return box.w > 0 && box.h > 0 ? box : { w: 320, h: 200 };
}

function fitSvg(svg, width, height) {
  const end = svg.indexOf(">");
  const root = svg.slice(0, end).replace(/\s(?:width|height|style)="[^"]*"/g, "");
  return `<svg width="${Math.round(width)}" height="${Math.round(height)}"${root.slice(4)}${svg.slice(end)}`;
}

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
  if (!WEB.test(url)) return;
  const platform = window()?.platform;
  const command = platform === "windows" ? "cmd" : platform === "linux" ? "xdg-open" : "open";
  const args = platform === "windows" ? ["/c", "start", "", url] : [url];
  exec(command, args).catch(() => {});
}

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
    const panel = props()?.panel;
    this.tab = panel === "base" ? "base" : panel === "diagram" ? "diagram" : props()?.tab === "changes" ? "changes" : "files";
    this.saved = new Map();
    this.entries = new Map();
    this.folders = new Set();
    this.pending = new Set();
    this.marks = new Map();
    this.changes = {};
    this.expanded = new Set();
    this.modes = {};
    this.opened = null;
    this.preview = null;
    this.revealed = null;
    this.mmdc = null;
    this.mmdcPath = null;
    this.mmdcShell = null;
    this.mmdcArgs = null;
    this.diagrams = {};
    this.diagramSize = {};
    this.scroll = ScrollHandle.new();
    this.loading = false;
    this.windowActive = window()?.active;
    this.basePick = { root: props()?.root ?? null, on: props()?.on ?? null, refs: [], error: null };
    if (checking()) return;
    if (this.tab === "base") this.loadRefs(cx);
    else if (this.tab === "diagram") this.loadDiagram(cx);
    else {
      this.refresh(cx);
      cx.timer.every(500, (cx) => this.refreshIfDue(cx));
    }
  }

  location() {
    return locate({ spaces: spaces(), panes: panes(), focused: focused() });
  }

  current(context) {
    return this.context === context && locationKey(this.location()) === context.key;
  }

  repoKey(root, on) {
    return JSON.stringify([on ?? null, root]);
  }

  refreshIfDue(cx) {
    const active = window()?.active !== false;
    const context = this.context;
    const refocused = active && this.windowActive === false;
    this.windowActive = active;
    if (!context) return;
    if (refocused && (context.dirtyAt || !context.watch)) context.catchUp = true;
    if (!active || this.loading) return;
    if (this.root && this.tab === "changes") {
      const override = (shared(BASE_KEY) ?? {})[this.repoKey(this.root, context.on)] ?? null;
      if (this.changes.override !== undefined && this.changes.override !== override) context.dirtyAt = Date.now() + 1;
    }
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
    this.entries.set(
      path,
      entries
        .slice(0, Math.max(0, Math.min(PER_FOLDER, TOTAL - used)))
        .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name)),
    );
    if (entries.length > PER_FOLDER || used + entries.length > TOTAL) this.limited = true;
  }

  async readMarks(root, context) {
    const r = await exec("git", [...READ, "status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames"], {
      cwd: root,
      on: context.on,
    });
    if (r.code !== 0) throw new Error(r.stderr);
    const marks = new Map();
    for (const [path, xy] of parsePorcelain(r.stdout)) marks.set(path, markOf(xy));
    return marks;
  }

  async resolveBase(git, hasHead, override) {
    if (!hasHead) return { ref: EMPTY_TREE, label: "(空仓库)" };
    const exists = async (ref) => (await git(["rev-parse", "--verify", "--quiet", ref]).catch(() => null))?.code === 0;
    if (override) {
      if (await exists(override)) return { ref: override, label: override };
      const overrides = shared(BASE_KEY) ?? {};
      delete overrides[this.repoKey(this.root, this.context?.on)];
      setShared(BASE_KEY, overrides);
    }
    for (const ref of DEFAULT_BASES) {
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
      this.changes = { ...this.changes, ...base, stamp, override };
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

  refresh(cx, force = false) {
    const found = this.location();
    const next = locationKey(found);
    const visiting = next !== this.context?.key;
    if (visiting) {
      const saved = this.saved.get(next);
      this.context?.watch?.pending?.cancel();
      this.closeFile();
      this.changes = {};
      this.revealed = null;
      this.saved.set(next, { folders: this.folders });
      this.context = { key: next, ...found, dirtyAt: 0 };
      this.entries = new Map();
      this.folders = new Set(saved?.folders ?? []);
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
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd: context.cwd, on: context.on }).catch(() => null);
        if (!this.current(context)) return;
        this.root = top?.code === 0 ? top.stdout.trim() : null;
        if (this.root) {
          this.watch(this.root, context, cx);
          const marks = await this.readMarks(this.root, context);
          if (!this.current(context)) return;
          this.marks = marks;
          if (this.tab === "changes") {
            await this.readChanges(this.root, context);
            if (!this.current(context)) return;
          }
        } else {
          this.marks = new Map();
          this.changes = {};
        }
        if (this.tab === "files") {
          for (const path of ["", ...this.folders]) {
            if (!this.current(context)) return;
            await this.loadFolder(path, context);
          }
        }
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
        if (folder !== path && !folder.startsWith(`${path}/`)) continue;
        this.folders.delete(folder);
        this.entries.delete(folder);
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
        if (this.preview.mode === "preview") await this.loadPreview(path, base, on, context, cx);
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

  setMode(mode, cx) {
    if (!this.preview) return;
    this.modes[extOf(this.preview.path)] = mode;
    this.openFile(this.preview.path, mode, cx);
  }

  async loadPreview(path, base, on, context, cx) {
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
      this.preview.segments = splitMermaid(body);
      if (this.preview.segments.some((segment) => segment.kind === "mermaid")) this.checkMmdc(cx);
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
    const changed = this.tab === "changes" ? (this.changes.files ?? []).find((file) => file.path === path) : null;
    if (changed?.status === "?") {
      const text = await readTextFile(`${base}/${path}`, { on }).catch(() => null);
      if (text === null || text.includes("\0")) lines = ["二进制文件，没有文本 diff"];
      else {
        const body = text.slice(0, TEXT_CAP).replace(/\n$/, "").split("\n").slice(0, DIFF_LINES);
        lines = [`@@ -0,0 +1,${body.length} @@`, ...body.map((line) => `+${line}`)];
      }
    } else {
      const against = this.tab === "changes" ? [this.changes.ref] : ["HEAD"];
      const r = await exec("git", [...READ, "diff", ...against, "--no-ext-diff", "--no-textconv", "--no-color", "--", path], {
        cwd: base,
        on,
      });
      if (r.code !== 0) throw new Error(r.stderr);
      const all = r.stdout.replace(/\n$/, "").split("\n");
      const first = all.findIndex((line) => line.startsWith("@@"));
      if (first < 0) lines = [this.tab === "files" && !this.marks.has(path) ? "没有未提交的改动" : "没有文本 diff"];
      else lines = all.slice(first);
    }
    if (this.preview?.path !== path || !this.current(context)) return;
    const rows = diffRows(
      lines.slice(0, DIFF_LINES).map((line) => (line.length > DIFF_WIDTH ? `${line.slice(0, DIFF_WIDTH)}… (行已截断)` : line)),
    );
    this.preview.rows = rows;
    this.preview.longest = Math.max(0, ...rows.map((row) => displayColumns(row.text)));
    this.preview.gutter = Math.max(4, String(Math.max(0, ...rows.map((row) => row.number ?? 0))).length);
  }

  async findMmdc(log) {
    if (window()?.platform === "windows") return { path: "mmdc", shell: null };
    const direct = await exec("sh", ["-c", "command -v mmdc"]).catch((e) => (log.push(`direct: ${e}`), null));
    const first = (result) => {
      log.push(`output: code=${result?.code} ${JSON.stringify((result?.stdout ?? "").slice(0, 200))} ${JSON.stringify((result?.stderr ?? "").slice(0, 200))}`);
      return result?.stdout.split("\n").map((line) => line.trim()).find((line) => /(^|[/\\])mmdc(\.cmd)?$/.test(line)) ?? null;
    };
    const found = first(direct);
    if (found) return { path: found, shell: null };
    const shell = (await exec("sh", ["-c", 'printf %s "$SHELL"']).catch(() => null))?.stdout.trim();
    log.push(`shell=${shell}`);
    if (!shell) return null;
    const viaShell = first(await exec(shell, ["-ic", "command -v mmdc"], { timeout: 20000 }).catch((e) => (log.push(`shell: ${e}`), null)));
    return viaShell ? { path: viaShell, shell } : null;
  }

  runMmdc(args, options) {
    const quote = (value) => `'${String(value).replace(/'/g, `'\\''`)}'`;
    if (!this.mmdcShell) return exec(this.mmdcPath, args, options);
    return exec(this.mmdcShell, ["-ic", [this.mmdcPath, ...args].map(quote).join(" ")], options);
  }

  async checkMmdc(cx) {
    if (this.mmdc === true) return;
    const log = [];
    try {
      const saved = shared(MMDC_KEY);
      let found = saved?.path ? saved : null;
      log.push(`saved=${JSON.stringify(found)}`);
      const use = async (candidate) => {
        this.mmdcPath = candidate.path;
        this.mmdcShell = candidate.shell;
        const version = await this.runMmdc(["--version"], { timeout: 20000 }).catch((e) => (log.push(`version: ${e}`), null));
        log.push(`version: code=${version?.code} ${JSON.stringify((version?.stdout ?? "").trim().slice(0, 80))}`);
        return version?.code === 0;
      };
      if (!(found && (await use(found)))) {
        found = await this.findMmdc(log);
        log.push(`found=${JSON.stringify(found)}`);
        if (found && (await use(found))) setShared(MMDC_KEY, found);
        else found = null;
      }
      this.mmdcPath = found?.path ?? null;
      this.mmdcShell = found?.shell ?? null;
      this.mmdc = Boolean(found);
      if (this.mmdc) this.mmdcArgs = await this.puppeteerArgs();
    } catch (e) {
      log.push(`error: ${e}`);
      this.mmdc = false;
      this.mmdcPath = null;
      this.mmdcShell = null;
    }
    const dir = `${appHome()}/${DIAGRAM_DIR}`;
    await exec("mkdir", ["-p", dir]).catch(() => {});
    await writeTextFile(`${dir}/check.txt`, log.join("\n"), await readTextFile(`${dir}/check.txt`)).catch(() => {});
    cx.notify();
  }

  async puppeteerArgs() {
    if (window()?.platform !== "macos") return [];
    const chrome = await exec("sh", ["-c", `test -x "${CHROME}"`]).catch(() => null);
    if (chrome?.code !== 0) return [];
    await exec("mkdir", ["-p", `${appHome()}/${DIAGRAM_DIR}`]);
    const path = `${appHome()}/${DIAGRAM_DIR}/puppeteer.json`;
    await writeTextFile(path, JSON.stringify({ executablePath: CHROME }), await readTextFile(path));
    return ["-p", "puppeteer.json"];
  }

  async renderDiagram(code, cx) {
    const id = diagramId(code);
    const name = `${darkTheme(theme()) ? "dark" : "light"}-${id}`;
    this.diagrams[id] = "rendering";
    cx.notify();
    try {
      const dir = `${appHome()}/${DIAGRAM_DIR}`;
      await exec("mkdir", ["-p", dir]);
      if ((await readTextFile(`${dir}/${name}.svg`)) === null) {
        const write = async (file, text) => writeTextFile(`${dir}/${file}`, text, await readTextFile(`${dir}/${file}`));
        await write(`${name}.mmd`, `${code}\n`);
        await write(`${name}.json`, JSON.stringify(DIAGRAM_CONFIG[name.startsWith("dark") ? "dark" : "light"]));
        const r = await this.runMmdc(
          ["-i", `${name}.mmd`, "-o", `${name}.svg`, "-b", "transparent", "-c", `${name}.json`, ...(this.mmdcArgs ?? [])],
          { cwd: dir, timeout: 60000 },
        );
        if (r.code !== 0) throw new Error((r.stderr || r.stdout || "mmdc failed").trim().split("\n").pop());
      }
      const box = viewBoxOf(await readTextFile(`${dir}/${name}.svg`));
      const shown = await this.fitted(name, box.w);
      this.diagramSize[name] = { file: shown.file, w: shown.w, h: shown.h };
      this.diagrams[id] = `done:${name}`;
    } catch (e) {
      this.diagrams[id] = `error:${String(e)}`;
    }
    cx.notify();
    if (String(this.diagrams[id]).startsWith("done:")) this.openDiagram(name);
  }

  async fitted(name, maxWidth) {
    const dir = `${appHome()}/${DIAGRAM_DIR}`;
    const svg = await readTextFile(`${dir}/${name}.svg`);
    if (svg === null) throw new Error("图表文件不存在");
    const box = viewBoxOf(svg);
    const width = Math.max(80, Math.min(box.w, maxWidth));
    const height = Math.max(24, (width * box.h) / box.w);
    const file = `${name}-${Math.round(width)}`;
    await writeTextFile(`${dir}/${file}.svg`, fitSvg(svg, width, height), await readTextFile(`${dir}/${file}.svg`));
    return { file, w: width, h: height };
  }

  openDiagram(name) {
    const box = this.diagramSize[name] ?? { w: 800, h: 500 };
    const width = Math.max(480, Math.min(box.w, 1800, (1100 * box.w) / box.h));
    const height = Math.max(360, (width * box.h) / box.w);
    openOverlay({
      mod: "repo-panel",
      kind: "window",
      key: `repo-panel-diagram-${name}`,
      width: Math.round(width + 32),
      height: Math.round(height + 68),
      props: { panel: "diagram", name, maxWidth: Math.round(width) },
    });
  }

  async loadDiagram(cx) {
    try {
      const name = String(props()?.name ?? "");
      this.diagram = await this.fitted(name, Math.max(320, Number(props()?.maxWidth) || 1000));
    } catch (e) {
      this.diagram = { error: String(e) };
    }
    cx.notify();
  }

  diagramWindow(t) {
    const d = this.diagram;
    return v_flex()
      .id("repo-panel-diagram-window")
      .size_full()
      .min_h(0)
      .bg(t.background)
      .text_color(t.foreground)
      .text_size(13)
      .child(
        h_flex()
          .h(36)
          .flex_none()
          .px(12)
          .gap(8)
          .items_center()
          .border_b(1)
          .border_color(t.border)
          .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child("mermaid 图表 · 拖动标题栏移动窗口"))
          .child(
            div()
              .id("repo-panel-diagram-close")
              .size(20)
              .flex()
              .items_center()
              .justify_center()
              .rounded(4)
              .text_size(14)
              .text_color(t.dim)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover))
              .on_click(() => {
                const id = props()?.overlay;
                if (id) closeOverlay(id);
              })
              .child("×"),
          ),
      )
      .child(
        h_flex()
          .flex_1()
          .min_h(0)
          .w_full()
          .p(12)
          .justify_center()
          .items_start()
          .overflow_x_scrollbar()
          .overflow_y_scrollbar()
          .when(!d, (el) => el.child(div().p(12).text_color(t.dim).child("加载中…")))
          .when(Boolean(d?.error), (el) => el.child(div().p(12).text_color(t.ansi1).child(d.error)))
          .when(Boolean(d?.file), (el) => el.child(image(`${DIAGRAM_DIR}/${d.file}.svg`).w(d.w).h(d.h).flex_none())),
      );
  }

  diagramBlock(segment, t) {
    const id = diagramId(segment.code);
    const state = this.diagrams[id] ?? "idle";
    const frame = (child) =>
      h_flex()
        .w_full()
        .flex_none()
        .min_h(44)
        .px(10)
        .gap(8)
        .items_center()
        .justify_center()
        .rounded(8)
        .border_1()
        .border_color(t.border)
        .child(child);
    if (state.startsWith("done:")) {
      const shown = this.diagramSize[state.slice(5)] ?? { file: `${state.slice(5)}-320`, w: 320, h: 200 };
      return h_flex()
        .id(`repo-panel-diagram-open-${id}`)
        .w_full()
        .h(shown.h + 16)
        .flex_none()
        .rounded(8)
        .border_1()
        .border_color(t.border)
        .overflow_x_scrollbar()
        .cursor_pointer()
        .tooltip("左右滚动查看，点击在独立窗口中打开")
        .hover((s) => s.border_color(t.muted))
        .on_click(() => this.openDiagram(state.slice(5)))
        .child(image(`${DIAGRAM_DIR}/${shown.file}.svg`).w(shown.w).h(shown.h).flex_none().m(8));
    }
    if (state === "rendering") return frame(div().text_size(12).text_color(t.dim).child("渲染中…"));
    if (state.startsWith("error:"))
      return frame(
        h_flex()
          .flex_1()
          .min_w(0)
          .gap(8)
          .items_center()
          .child(div().flex_1().min_w(0).text_size(12).text_color(t.ansi1).child(state.slice(6)))
          .child(this.action(`repo-panel-diagram-retry-${id}`, "重试", (cx) => this.renderDiagram(segment.code, cx))),
      );
    return frame(
      h_flex()
        .flex_1()
        .min_w(0)
        .gap(8)
        .items_center()
        .child(div().flex_1().min_w(0).text_size(12).text_color(t.dim).child("mermaid 图表"))
        .child(this.action(`repo-panel-diagram-render-${id}`, "渲染", (cx) => this.renderDiagram(segment.code, cx))),
    );
  }

  action(id, label, onClick) {
    const t = theme();
    return div()
      .id(id)
      .h(24)
      .px(10)
      .flex_none()
      .flex()
      .items_center()
      .rounded(6)
      .bg(t.selected)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => onClick(cx))
      .child(div().text_size(11.5).text_color(t.foreground).child(label));
  }

  followLink(url, cx) {
    const link = resolveLink(url, this.preview?.path ?? "");
    if (link.kind === "file") this.openFile(link.path, "preview", cx);
    else if (link.kind === "web") openExternal(url);
  }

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
      const r = await exec(
        "git",
        ["for-each-ref", "--format=%(refname:short)", "refs/heads", "refs/remotes"],
        { cwd: this.basePick.root ?? undefined, on: this.basePick.on },
      );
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
          .when(this.opened === path, (el) => el.bg(t.selected))
          .hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => (entry.dir ? this.toggle(path, cx) : this.openFile(path, null, cx)))
          .when(entry.dir, (el) => el.child(icon(open ? "chevron-down" : "chevron-right", 12, t.dim)))
          .when(!entry.dir, (el) => el.child(div().w(12).flex_none()))
          .child(icon(entry.dir ? "folder" : "file", 14, t.muted))
          .child(div().flex_1().min_w(0).truncate().child(entry.name))
          .when(Boolean(mark), (el) => el.child(div().text_size(11).text_color(statusColor(mark, t)).child(mark))),
      );
      if (entry.dir && open) this.rows(path, depth + 1, out, t);
    }
    return out;
  }

  filesTree(t) {
    const empty = !this.entries.get("")?.length;
    return v_flex()
      .id("repo-panel-tree")
      .flex_1()
      .min_h(0)
      .overflow_y_scrollbar()
      .p(6)
      .children(this.rows("", 0, [], t))
      .when(Boolean(this.error) || empty, (el) =>
        el.child(
          div()
            .p(8)
            .text_size(12)
            .text_color(t.dim)
            .child(this.error || (this.loading ? "加载中…" : this.context?.cwd ? "没有文件" : "没有目录")),
        ),
      )
      .when(this.limited, (el) => el.child(div().p(8).text_size(11).text_color(t.dim).child("每个目录最多 500 项，共 5,000 项")));
  }

  changeRow(row, t) {
    const n = row.node;
    const pending = !n.dir && this.marks.has(n.path);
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
      .when(this.opened === n.path, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => (n.dir ? this.fold(n.path, cx) : this.openFile(n.path, n.status === "D" ? "diff" : null, cx)))
      .when(n.dir, (el) => el.child(icon(this.expanded.has(n.path) ? "chevron-down" : "chevron-right", 12, t.dim)))
      .when(!n.dir, (el) => el.child(div().w(12).text_size(11).flex_none().text_color(statusColor(n.status, t)).child(n.status === "?" ? "A" : n.status)))
      .child(icon(n.dir ? "folder" : "file", 14, t.muted))
      .child(div().flex_1().min_w(0).truncate().child(n.oldPath ? `${baseName(n.oldPath)} → ${n.name}` : n.name))
      .when(n.dir, (el) => el.child(div().text_size(11).text_color(t.dim).child(String(n.count))))
      .when(!n.dir && n.add > 0, (el) => el.child(div().text_size(11).text_color(t.ansi2).child(`+${n.add}`)))
      .when(!n.dir && n.del > 0, (el) => el.child(div().text_size(11).text_color(t.ansi1).child(`−${n.del}`)))
      .when(pending, (el) => el.child(div().size(5).flex_none().rounded_full().bg(t.working)));
  }

  fold(path, cx) {
    if (this.expanded.has(path)) this.expanded.delete(path);
    else this.expanded.add(path);
    cx.notify();
  }

  totals() {
    return (this.changes.files ?? []).reduce(
      (sum, file) => ({ add: sum.add + file.add, del: sum.del + file.del }),
      { add: 0, del: 0 },
    );
  }

  changesTree(t) {
    const tree = buildTree(this.changes.files ?? []);
    const collapsed = new Set();
    const collect = (node) => {
      for (const child of node.children) {
        if (!child.dir) continue;
        if (!this.expanded.has(child.path)) collapsed.add(child.path);
        collect(child);
      }
    };
    collect(tree);
    const rows = treeRows(tree, collapsed);
    const context = this.context;
    if (context && this.revealed !== context.key) {
      this.revealed = context.key;
      const prefix = this.root && context.cwd?.startsWith(`${this.root}/`) ? `${context.cwd.slice(this.root.length + 1)}/` : null;
      const index = rows.findIndex((row) => prefix && row.node.path.startsWith(prefix));
      if (index >= 0) this.scroll.scroll_to_item(index);
    }
    const message = this.error
      ? String(this.error)
      : this.loading
        ? "加载中…"
        : this.root
          ? this.changes.stamp
            ? "当前分支相对基线没有变更"
            : ""
          : "不是 git 仓库";
    return v_flex()
      .id("repo-panel-changes")
      .flex_1()
      .min_h(0)
      .overflow_y_scrollbar()
      .track_scroll(this.scroll)
      .p(6)
      .children(rows.map((row) => this.changeRow(row, t)))
      .when(!rows.length && message, (el) => el.child(div().p(8).text_size(12).text_color(t.dim).child(message)))
      .when(Boolean(this.changes.limited), (el) =>
        el.child(div().p(8).text_size(11).text_color(t.dim).child(`只显示前 ${MAX_FILES} 个文件`)),
      );
  }

  panelHeader(t) {
    const changes = this.tab === "changes";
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
      .child(div().font_semibold().child(changes ? "Changes" : "Files"))
      .when(changes, (el) => el.child(div().text_size(11).text_color(t.muted).child(String(files.length))))
      .when(changes, (el) =>
        el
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
          .child(div().text_size(11).text_color(t.ansi2).child(`+${add}`))
          .child(div().text_size(11).text_color(t.ansi1).child(`−${del}`)),
      )
      .when(!changes, (el) =>
        el.child(
          div()
            .flex_1()
            .min_w(0)
            .truncate()
            .text_right()
            .text_size(12)
            .text_color(t.dim)
            .child(this.context?.cwd ? baseName(this.context.cwd) : ""),
        ),
      )
      .when(Boolean(this.error), (el) => el.child(div().text_size(11).text_color(t.ansi1).tooltip(String(this.error)).child("!")));
  }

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
      .child(
        div()
          .w(this.preview.gutter * charWidth(size) + 2)
          .flex_none()
          .text_right()
          .text_color(t.dim)
          .child(number === undefined ? "" : String(number)),
      )
      .child(div().flex_1().min_w(0).truncate().child(text));
  }

  previewBody(t) {
    const p = this.preview;
    const font = settings();
    if (p.note) return div().flex_1().min_h(0).p(12).text_size(12).text_color(t.dim).child(p.note);
    if (p.mode === "preview") {
      if (p.text !== null) {
        const segments = this.mmdc ? p.segments : [{ kind: "text", text: p.text }];
        return v_flex()
          .id("repo-panel-markdown")
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .p(14)
          .gap(10)
          .children(
            segments.map((segment, index) =>
              segment.kind === "text"
                ? div().w_full().flex_none().child(
                    TextView.markdown(`repo-panel-md-${index}-${p.path}`, segment.text)
                      .selectable(true)
                      .on_link_click((url, cx) => this.followLink(url, cx)),
                  )
                : this.diagramBlock(segment, t),
            ),
          );
      }
      if (p.state) return Editor.new(p.state).font_family(font.font_family).text_size(font.font_size).flex_1().min_h(0);
      return div().flex_1().min_h(0).p(12).text_size(12).text_color(t.dim).child("加载中…");
    }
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
                v_virtual_list(
                  "repo-panel-diff",
                  p.rows.length,
                  rowHeight(size),
                  (i) => String(i),
                  (range) => p.rows.slice(range.start, range.end).map((row) => this.diffRow(row, t, size)),
                ).size_full(),
              ),
          ),
      )
      .child(Scrollbar.vertical("repo-panel-diff").viewport_from_layout().absolute().inset_0());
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
      .when(Boolean(this.basePick.error), (el) =>
        el.child(div().px(8).pt(4).text_size(11).text_color(t.ansi1).child(this.basePick.error)),
      );
  }

  render(cx) {
    const t = theme();
    if (this.tab === "base") return this.basePicker(t);
    if (this.tab === "diagram") return this.diagramWindow(t);
    if (locationKey(this.location()) !== this.context?.key) this.refresh(cx);
    else this.refreshIfDue(cx);
    const body = this.preview
      ? [this.previewHeader(t), this.previewBody(t)]
      : this.tab === "changes"
        ? [this.panelHeader(t), this.changesTree(t)]
        : [this.panelHeader(t), this.filesTree(t)];
    return v_flex()
      .id(`repo-panel-${this.tab}`)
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
}
