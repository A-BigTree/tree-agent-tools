# Multi-Repo Sidebar Agents Tab Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 在 `multi-repo-sidebar` 头部增加 `需求 | Agents` 切换，Agents 视图对齐 Herdr 默认 agents 列表，并支持按需求分组与按优先级排序。

**Architecture:** 纯逻辑集中在新增的 `lib/agents-view.js`（收集行、状态归一化、分组排序、变化计时），`main.js` 只负责视图分派与渲染。视图与排序状态分别存 `shared("multi-repo.view")` 与 `shared("agents.sort")`，窄栏复用现有 rail 结构。

**Tech Stack:** Herdr mod（gpui-kit / gpui-base）、Node `node:test`、Lucide SVG 图标。

---

### Task 1: 图标资源

**Files:**
- Create: `mods/multi-repo-sidebar/icons/clock.svg`
- Create: `mods/multi-repo-sidebar/icons/layers.svg`
- Create: `mods/multi-repo-sidebar/icons/pin.svg`
- Create: `mods/multi-repo-sidebar/icons/pin-off.svg`
- Create: `mods/multi-repo-sidebar/icons/check.svg`

**Step 1:** 按现有图标格式（24×24、`stroke="currentColor"`、`stroke-width="1.7"`）写入 Lucide 路径。

**Step 2:** 运行 `herdr-app check mods/multi-repo-sidebar`，期望 `check passed`。

---

### Task 2: 纯逻辑 `lib/agents-view.js`

**Files:**
- Create: `mods/multi-repo-sidebar/lib/agents-view.js`
- Test: `tests/agents-view.test.mjs`

**Step 1: 写失败测试**

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  collectAgents,
  formatDuration,
  groupRows,
  kidStatus,
  normalizeSort,
  trackChanges,
} from "../mods/multi-repo-sidebar/lib/agents-view.js";

const program = { agent: true, name: "Agent", icon: null, tint: false };
const terminal = (fields) => ({ state: "live", program, ...fields });

test("normalizeSort defaults to grouped", () => {
  assert.equal(normalizeSort(undefined), "grouped");
  assert.equal(normalizeSort("priority"), "priority");
  assert.equal(normalizeSort("nope"), "grouped");
});

test("kidStatus maps error to blocked and done to idle", () => {
  assert.equal(kidStatus({ address: "k1", status: "error" }, new Map()), "blocked");
  assert.equal(kidStatus({ address: "k1", status: "done" }, new Map()), "idle");
  assert.equal(kidStatus({ address: "k1", status: "idle" }, new Map([["k1", "working"]])), "working");
});

test("collectAgents nests live children and dedupes listed sub-agents", () => {
  const agents = [
    { address: "a1", pane: "p1", space: "s1", space_name: "需求 A", tab: "t1", tab_name: "总控", status: "working", program, title: "a1", seq: 5, pinned: false, focused: false },
    { address: "a2", pane: "p2", space: "s1", space_name: "需求 A", tab: "t1", tab_name: "总控", status: "idle", program, title: "a2", seq: 3, pinned: false, focused: false },
    { address: "k1", pane: "p3", space: "s1", space_name: "需求 A", tab: "t1", tab_name: "总控", status: "working", program, title: "k1", seq: 2, pinned: false, focused: false },
  ];
  const terminals = [
    terminal({ address: "a1", parent: null, name: "a1", status: "working" }),
    terminal({ address: "a2", parent: null, name: "a2", status: "idle" }),
    terminal({ address: "k1", parent: "a1", name: "kid one", status: "working" }),
  ];
  const result = collectAgents({ agents, terminals, spaces: [], panes: [], focused: null });
  assert.deepEqual(result.rows.map((row) => row.address), ["a1", "a2"]);
  assert.deepEqual(result.rows[0].subs.map((sub) => sub.t.address), ["k1"]);
  assert.equal(result.rows[0].urgency, 2);
});

test("collectAgents keeps a pinned nested sub-agent as its own row", () => {
  const agents = [
    { address: "a1", pane: "p1", space: "s1", space_name: "A", tab: "t1", tab_name: "T", status: "idle", program, title: "a1", seq: 5, pinned: false, focused: false },
    { address: "k1", pane: "p2", space: "s1", space_name: "A", tab: "t1", tab_name: "T", status: "blocked", program, title: "k1", seq: 2, pinned: true, focused: false },
  ];
  const terminals = [
    terminal({ address: "a1", parent: null }),
    terminal({ address: "k1", parent: "a1", status: "error" }),
  ];
  const result = collectAgents({ agents, terminals, spaces: [], panes: [], focused: null });
  assert.deepEqual(result.rows.map((row) => row.address), ["a1", "k1"]);
  assert.equal(result.rows[0].urgency, 4);
});

test("groupRows puts pinned first and orders groups by urgency", () => {
  const row = (address, urgency, seq, extra = {}) => ({
    address, urgency, seq, space: "s1", spaceName: "需求 A", status: "idle", pinned: false, subs: [], ...extra,
  });
  const rows = [
    row("a", 1, 1),
    row("b", 4, 2, { space: "s2", spaceName: "需求 B", status: "blocked" }),
    row("c", 4, 3),
    row("p", 0, 9, { pinned: true }),
  ];
  const groups = groupRows(rows, "grouped", {});
  assert.deepEqual(groups.map((group) => group.id), ["pinned", "sp-s1", "sp-s2"]);
  assert.deepEqual(groups[1].members.map((item) => item.address), ["c", "a"]);
});

test("groupRows priority makes status sections", () => {
  const row = (address, urgency, status) => ({
    address, urgency, seq: 1, space: "s1", spaceName: "A", status, pinned: false, subs: [],
  });
  const groups = groupRows([row("a", 4, "blocked"), row("b", 2, "working"), row("c", 1, "idle")], "priority", {});
  assert.deepEqual(groups.map((group) => group.id), ["sec-4", "sec-2", "sec-1"]);
  assert.deepEqual(groups.map((group) => group.label), ["Needs you", "Working", "Idle"]);
});

test("formatDuration", () => {
  assert.equal(formatDuration(30 * 1000), "<1m");
  assert.equal(formatDuration(5 * 60 * 1000), "5m");
  assert.equal(formatDuration(3 * 3600 * 1000), "3h");
  assert.equal(formatDuration(2 * 86400 * 1000), "2d");
});

test("trackChanges stamps state changes", () => {
  const rows = [{ address: "a", status: "working" }, { address: "b", status: "done" }];
  const first = trackChanges(rows, {}, 1000);
  assert.equal(first.dirty, true);
  assert.equal(first.changed.a.s, "working");
  assert.equal(first.changed.b.s, "idle");
  const second = trackChanges(rows, first.changed, 2000);
  assert.equal(second.dirty, false);
  assert.equal(second.changed.a.at, 1000);
});
```

**Step 2:** 运行 `node --test tests/agents-view.test.mjs`，期望因模块不存在失败。

**Step 3:** 实现 `lib/agents-view.js`：

```js
import { RANK, normalizeId } from "./model.js";

export const SECTION = { 4: "Needs you", 3: "Done", 2: "Working", 1: "Idle" };
export const SECTION_STATUS = { 4: "blocked", 3: "done", 2: "working" };
export const SORTS = [
  { id: "priority", label: "按优先级", icon: "clock" },
  { id: "grouped", label: "按需求分组", icon: "layers" },
];

export function normalizeSort(value) {
  return value === "priority" ? "priority" : "grouped";
}

export function clean(text) {
  return (text ?? "")
    .replace(
      /^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u,
      "",
    )
    .trim();
}

export function leadPanes(all) {
  const leads = new Map();
  for (const pane of all) {
    if (!pane.terminal) continue;
    const current = leads.get(pane.tab);
    if (!current || (!current.program?.agent && (pane.program?.agent || (!current.focused && pane.focused)))) {
      leads.set(pane.tab, pane);
    }
  }
  return leads;
}

export function titleFor(tab, lead) {
  const program = lead?.program?.name;
  const live = clean(lead?.title);
  const path = /^[~/]|^[A-Za-z]:\\/.test((lead?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling =
    live &&
    live !== (lead?.terminal ?? lead?.address) &&
    live !== program &&
    !path &&
    !live.includes("@") &&
    live.toLowerCase() !== lead?.program?.key;
  return (tab?.name === program || !tab?.named) && telling ? live : tab?.name;
}

export function kidStatus(terminal, listed) {
  if (listed.has(terminal.address)) return listed.get(terminal.address);
  if (terminal.status === "error") return "blocked";
  if (terminal.status === "done") return "idle";
  return terminal.status ?? null;
}

export function tree(all, address, lead = []) {
  const kids = all.filter(
    (kid) => String(kid.parent ?? "") === String(address) && kid.state === "live",
  );
  return kids.flatMap((kid, index) => {
    const last = index === kids.length - 1;
    return [
      { t: kid, lines: [...lead, last ? "└" : "├"] },
      ...tree(all, kid.address, [...lead, last ? " " : "│"]),
    ];
  });
}

export function formatDuration(ms) {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

export function collectAgents({ agents = [], terminals = [], spaces = [], panes = [], focused = null } = {}) {
  const listed = new Map(agents.map((agent) => [agent.address, agent.status]));
  const nested = new Set(agents.flatMap((agent) => tree(terminals, agent.address).map((sub) => sub.t.address)));
  const rows = agents.filter((agent) => agent.pinned || !nested.has(agent.address));

  const tabCounts = new Map();
  for (const agent of rows) tabCounts.set(agent.tab, (tabCounts.get(agent.tab) ?? 0) + 1);

  const leads = leadPanes(panes);
  const tabs = new Map(spaces.flatMap((space) => (space.tabs ?? []).map((tab) => [tab.id, tab])));

  const labels = new Map();
  const details = new Map();
  for (const agent of rows) {
    const tab = tabs.get(agent.tab);
    const many = (tabCounts.get(agent.tab) ?? 0) > 1;
    const raw = tab ? titleFor(many ? { ...tab, named: false } : tab, many ? agent : leads.get(agent.tab)) : null;
    const label = raw || agent.tab_name || agent.title || agent.program?.name || "";
    labels.set(agent.address, label);
    details.set(agent.address, /^\d+$/.test(label) ? null : label);
  }

  const seen = new Map();
  for (const agent of rows) {
    const key = `${agent.space_name ?? ""}\u0000${details.get(agent.address) ?? ""}`;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  for (const agent of rows) {
    if (details.get(agent.address) == null && seen.get(`${agent.space_name ?? ""}\u0000`) > 1) {
      details.set(agent.address, labels.get(agent.address));
    }
  }

  const kidRank = (terminal) => {
    const status = kidStatus(terminal, listed);
    return RANK[status === "done" ? "idle" : status] ?? 0;
  };

  return {
    listed,
    focused: focused?.agent ?? null,
    rows: rows.map((agent) => ({
      address: agent.address,
      pane: agent.pane,
      space: normalizeId(agent.space),
      spaceName: agent.space_name || "",
      tab: agent.tab,
      status: agent.status,
      program: agent.program,
      title: agent.title,
      seq: Number(agent.seq ?? 0),
      pinned: Boolean(agent.pinned),
      focused: Boolean(agent.focused),
      label: labels.get(agent.address),
      detail: details.get(agent.address),
      machine: agent.address.includes("/") ? agent.address.split("/")[0] : null,
      subs: tree(terminals, agent.address),
      urgency: Math.max(
        RANK[agent.status] ?? 0,
        ...tree(terminals, agent.address).map((sub) => kidRank(sub.t)),
      ),
    })),
  };
}

export function groupRows(rows, sort, changed = {}) {
  const order = (a, b) =>
    b.urgency - a.urgency ||
    (changed?.[b.address]?.at ?? 0) - (changed?.[a.address]?.at ?? 0) ||
    b.seq - a.seq;

  const pinned = rows.filter((row) => row.pinned).sort(order);
  const rest = rows.filter((row) => !row.pinned).sort(order);
  const groups = [];
  if (pinned.length) groups.push({ id: "pinned", label: "Pinned", status: null, members: pinned });

  if (sort === "priority") {
    for (const row of rest) {
      const rank = row.urgency || RANK.idle;
      const id = `sec-${rank}`;
      if (groups.at(-1)?.id === id) groups.at(-1).members.push(row);
      else groups.push({ id, label: SECTION[rank], status: SECTION_STATUS[rank] ?? null, members: [row] });
    }
    return groups;
  }

  const bySpace = new Map();
  for (const row of rest) {
    const id = `sp-${row.space}`;
    let group = bySpace.get(id);
    if (!group) {
      group = { id, label: row.spaceName, status: null, members: [] };
      bySpace.set(id, group);
      groups.push(group);
    }
    group.members.push(row);
  }
  return groups;
}

export function trackChanges(rows, previous, now) {
  const changed = previous && typeof previous === "object" ? { ...previous } : {};
  let dirty = false;
  for (const row of rows) {
    const status = row.status === "done" ? "idle" : row.status;
    if (changed[row.address]?.s === status) continue;
    changed[row.address] = { s: status, at: now };
    dirty = true;
  }
  if (!dirty) return { changed, dirty };
  const listed = new Set(rows.map((row) => row.address));
  for (const [address, entry] of Object.entries(changed)) {
    if (!listed.has(address) && now - entry.at > 30 * 86400000) delete changed[address];
  }
  return { changed, dirty };
}
```

**Step 4:** 运行 `node --test tests/agents-view.test.mjs`，期望全部通过。

**Step 5:** 运行 `node --test tests/*.test.mjs`，期望无回归。

---

### Task 3: UI 状态组件

**Files:**
- Modify: `mods/multi-repo-sidebar/lib/ui.js`

**Step 1:** 在 `Status` 后追加 `AgentStatus(t, status, compact = false)`：blocked 非 compact 显示 `Needs you` 徽标，compact 显示 `!`；working 复用 spinner；done 实心点；idle 空心环。

**Step 2:** 运行 `node --test tests/*.test.mjs` 与 `herdr-app check mods/multi-repo-sidebar`。

---

### Task 4: 视图切换与头部分段控件

**Files:**
- Modify: `mods/multi-repo-sidebar/main.js`

**Step 1:** 新增常量 `AGENT_CHANGED_KEY = "multi-repo.agents.changed"`；`init` 读取 `this.agentChanged = readMap(AGENT_CHANGED_KEY)`、`this.folded = new Set()`、`this.agentHover = null`、`this.agentListed = new Map()`；`panel` 允许 `"sort"`。

**Step 2:** 新增方法：

```js
view() {
  return shared("multi-repo.view") === "agents" ? "agents" : "requirements";
}
setView(view) {
  setShared("multi-repo.view", view === "agents" ? "agents" : "requirements");
}
agentSort() {
  return normalizeSort(shared("agents.sort"));
}
openSortMenu() {
  openOverlay({
    mod: "multi-repo-sidebar",
    kind: "popup",
    width: 200,
    height: 150,
    props: { panel: "sort" },
  });
}
```

**Step 3:** 新增 `header(t, requirementCount, agentCount)`，左侧 `需求 | Agents` 两个分段按钮，右侧按视图渲染：Agents 视图为排序（`clock` / `layers`）+ 设置；需求视图为设置 + 新建 space。

**Step 4:** `full()` 用 `this.header(...)` 替换旧头部；`rail()` 底部改用新的 `railFooter(t)`，其中包含 `≡` / `A` 视图切换与 `»` 展开。

**Step 5:** `render(cx)` 在构建需求模型前分派：`if (this.view() === "agents") return this.agentsPanel(t, focused());`；`agentsPanel` 将 `this.model = null`，确保 git 定时器不再读取。

**Step 6:** `sortMenu(t)` 渲染两个排序项，点击写 `setShared("agents.sort", id)` 并 `closeOverlay(props().overlay)`。

---

### Task 5: Agents 列表渲染

**Files:**
- Modify: `mods/multi-repo-sidebar/main.js`

**Step 1:** `agentsPanel(t, focus)`：

```js
this.model = null;
const now = Date.now();
const data = collectAgents({ agents: agents(), terminals: terminals(), spaces: spaces(), panes: panes(), focused: focus });
this.agentListed = data.listed;
const tracked = trackChanges(data.rows, this.agentChanged, now);
if (tracked.dirty) {
  this.agentChanged = tracked.changed;
  writeMap(AGENT_CHANGED_KEY, this.agentChanged);
}
const groups = groupRows(data.rows, this.agentSort(), this.agentChanged);
const display = groups.flatMap((group) => group.members);
setAgentOrder(display.map((row) => row.address));
if (narrow()) return this.agentsRail(t, data, display);
return this.agentsFull(t, data, groups, now);
```

**Step 2:** `agentsFull` 渲染头部、空态、分组头与 agent 行；分组折叠用 `this.folded`；子 agent 行复用 `Rail`。

**Step 3:** `agentRow` 实现 30px 行：程序图标、名称/详情、machine、折叠按钮、hover pin、相对时间、`AgentStatus`；点击 `pane.focus`，右键 `openAgentMenu`。

**Step 4:** `subAgentRow` 实现 26px 行：树线、程序图标、名称、状态；已列出的子 agent 用 `run("pane.focus", { terminal })`，否则 `terminal.peek`。

**Step 5:** `agentsRail` 渲染紧凑行（序号 + 状态），底部复用 `railFooter`。

**Step 6:** 需求视图 `render` 保持原有 `setAgentOrder(model.order)`；Agents 视图使用当前展示顺序。

---

### Task 6: 验证与文档

**Files:**
- Modify: `mods/multi-repo-sidebar/mod.json`（`0.5.0`）
- Modify: `RECIPE.md`
- Modify: `README.md`

**Step 1:** 运行 `node --test tests/*.test.mjs`，期望全部通过。

**Step 2:** 运行 `herdr-app check mods/multi-repo-sidebar`，期望 `check passed`。

**Step 3:** `./sync.sh --use` 安装并切换，`herdr-app status` 检查 `errors: []`；手动验证两种排序、pin、折叠、窄栏。

**Step 4:** 更新 RECIPE/README：记录新视图、排序键、图标与状态规则。

**Step 5:** 提交（用户确认后）。
