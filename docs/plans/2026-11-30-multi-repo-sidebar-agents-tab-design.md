# Multi-Repo Sidebar Agents Tab 设计

日期：2026-11-30
状态：已确认，待实现
分支：`feat/multi-repo-sidebar-agents-tab`

## 背景

`multi-repo-sidebar` 目前只展示需求（space）维度的仓库与 agent 树。Herdr 默认侧边栏另有一块 `agents` mod：按状态列出所有 agent，支持「按 space 分组」与「按优先级」两种排序、子 agent 折叠、pin 和相对时间。切到本 mod 的 layout 后，这块能力消失。

目标是在本 mod 内增加一个 Agents 视图，行为对齐默认 `agents` mod，同时复用需求（space）概念做分组。

## 目标

- 侧边栏头部增加 `需求 | Agents` 分段切换，状态持久化到 `shared("multi-repo.view")`。
- Agents 视图对齐默认 `agents` mod：程序图标、名称、状态、相对时间、pin、子 agent 树与折叠、分组折叠。
- 支持两种排序，复用 Herdr 的 `shared("agents.sort")`：
  - `grouped`：按需求（space）分组；组按最紧急 agent 排序，组内按优先级排序。
  - `priority`：按 `Needs you / Done / Working / Idle` 分区，行上带需求名。
- 窄栏（<160px）下 Agents 视图渲染紧凑行（序号 + 状态），需求视图保持现有头像 rail。
- 不新增 Herdr 数据模型，不引入网络请求。

## 非目标

- 不替换默认 `agents` mod，也不修改 Herdr 自带文件。
- 不在 Agents 视图构建仓库/分支模型，不触发 git 读取。
- 不实现新的 pin 存储；pin 状态只读 `agent.pinned` 并调用 `terminal.pin`。
- 不处理默认 mod 的历史 `pins` localStorage 迁移。

## 数据来源

全部来自现有 API：

- `agents()`：`address`、`pane`、`space`、`space_name`、`tab`、`tab_name`、`status`、`program`、`title`、`seq`、`pinned`、`focused`。
- `terminals()`：子 agent 树的 `address`、`parent`、`state`、`name`、`title`、`program`、`status`、`report`。
- `spaces()`：tab 的 `id`、`name`、`named`，用于标题回退。
- `panes()`：`tab`、`terminal`、`focused`，用于每个 tab 的 lead 行。
- `focused()`：当前聚焦的 agent。

## 纯逻辑：lib/agents-view.js

- `collectRows({ agents, terminals, spaces, panes, focused })`
  - 以 `agents()` 为行主体；`terminals()` 中 `state === "live"` 的子 agent 组成树。
  - 子 agent 状态：在 `agents()` 里的保留自身状态；否则 `error → blocked`、`done → idle`。
  - 有 pane 且已在树中显示的子 agent 不重复成行，除非 `pinned`。
  - 每行带：`label`（tab 名 / 标题 / 程序名）、`detail`、`machine`、`tabCount`、`subs`、`urgency`、`changedAt`。
- `clean()` / `title()` / `leadPanes()`：照默认 mod 处理状态前缀、路径、程序名与自动 tab 数字。
- `groupRows(rows, { sort, changed })`
  - 先按 `pinned` 拆组，再按 `grouped` / `priority` 生成分组。
  - `grouped` 的组 id 为 `sp-<space>`，label 为 `space_name`；`priority` 的组 id 为 `sec-<rank>`。
  - 组间按最紧急 agent 的 rank，组内按 `rank desc → changedAt desc → seq desc`。
- `trackChanges(rows, previous, now)`：状态变化时间戳；`done` 与 `idle` 合并计时；超过 30 天且已消失的条目清理。
- `formatDuration(ms)`：`<1m`、`Nm`、`Nh`、`Nd`。

## 渲染

### 头部

- 40px 高，左侧分段控件：`需求` + 数量 pill，`Agents` + 数量 pill。
- 需求视图右侧：设置、新建 space（现有行为）。
- Agents 视图右侧：设置、排序切换按钮（`clock` / `layers` 图标）。
- 排序按钮打开本 mod 的 popup：`props: { panel: "sort" }`，点击项写 `shared("agents.sort")` 并关闭。

### 宽栏 Agents 列表

- 分组头 28px：label、数量；折叠时显示 `›` 和最紧急状态徽标。
- Agent 行 30px：16px 程序图标、名称、可选 `· 详情`、右侧相对时间和状态。hover 时显示 pin 按钮。
- 子 agent 行 26px：8px 缩进 + 8px 树线、6px 间距（每深一层 +10px）；点击聚焦或 peek。
- 状态视觉复用默认语义：`blocked` 在 priority 分区用 `Needs you` 徽标，其余用 `!`；`working` 900ms spinner；`done` 实心点；`idle` 空心环。

### 窄栏

- 需求视图：现有头像 rail + 底部新增视图切换（`≡` / `A`）。
- Agents 视图：紧凑行 `序号 + 状态`，点击聚焦；底部同样保留视图切换和 `»` 展开按钮。
- 窄栏不显示分组头。

### 点击

- Agent 行：`run("pane.focus", { pane })`。
- 子 agent 行：有 pane → `pane.focus`；无 pane → `terminal.peek`。
- 右键 Agent 行：复用现有 `panel: "actions"` 弹窗。
- Pin：`run("terminal.pin", { terminal, pinned })`。

## 状态与刷新

- `shared("multi-repo.view")`：`requirements` | `agents`，默认 `requirements`。
- `shared("agents.sort")`：`grouped` | `priority`，默认 `grouped`。
- 状态变化时间存 `localStorage["multi-repo.agents.changed"]`，与默认 mod 的 `changed` 键隔离。
- Agents 视图每 30s `cx.notify()` 刷新相对时间；不启动 git 定时器。
- 需求视图维持现有 1s 停靠、1.5s git 刷新。
- 两个视图分别调用 `setAgentOrder`：需求视图用树顺序，Agents 视图用当前列表顺序。

## 测试

- 新增 `tests/agents-view.test.mjs`：状态归一化、urgency、嵌套去重、pinned 优先、grouped 分组与顺序、priority 分区、标题回退、相对时间。
- 现有测试全部保持通过。
- `herdr-app check mods/multi-repo-sidebar` 输出 `check passed`。

## 改动文件

- `mods/multi-repo-sidebar/main.js`
- `mods/multi-repo-sidebar/lib/agents-view.js`（新增）
- `mods/multi-repo-sidebar/lib/ui.js`
- `mods/multi-repo-sidebar/mod.json`（0.5.0）
- `tests/agents-view.test.mjs`（新增）
- `RECIPE.md`、`README.md`
