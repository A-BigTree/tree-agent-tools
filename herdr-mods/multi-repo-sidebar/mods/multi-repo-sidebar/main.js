import { View, div } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import {
  agents,
  checking,
  closeOverlay,
  exec,
  focused,
  home,
  layout,
  openOverlay,
  panes,
  props,
  run,
  setAgentOrder,
  setShared,
  shared,
  spaces,
  terminals,
  theme,
  watchFolder,
  window,
} from "herdr";
import { baseName, buildRequirements, displayName, normalizeId, rankOf } from "./lib/model.js";
import {
  DOCK_OFF_KEY,
  DOCK_SEQ_KEY,
  DOCKED_KEY,
  adoptDockedTabs,
  dockGroups,
  dockableChildren,
  dockedGroup,
  gridPlan,
  groupName,
  nextGroupSequence,
  reconcileDocks,
  spaceFromChain,
} from "./lib/docking.js";
import {
  GRIDS_KEY,
  heightFix,
  planRows,
  resizePx,
  widthFix,
} from "./lib/grid.js";
import {
  cacheKey,
  dueRequests,
  nextBatch,
  parseGitStatus,
  parseRepoRoot,
  uniqueRequests,
} from "./lib/branches.js";
import {
  PREFERENCES_KEY,
  PREFERENCE_TOGGLES,
  clampDockColumns,
  normalizePreferences,
  togglePreference as flipPreference,
} from "./lib/preferences.js";
import { Avatar, AgentStatus, BranchStatus, CountPill, Icon, IconButton, ProgramIcon, Rail, Status, ToggleRow } from "./lib/ui.js";
import {
  SORTS,
  collectAgents,
  formatDuration,
  groupRows,
  kidStatus,
  normalizeSort,
  trackChanges,
} from "./lib/agents-view.js";

const AGENT_CHANGED_KEY = "multi-repo.agents.changed";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

function readSet(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "[]");
    return new Set(Array.isArray(value) ? value : []);
  } catch {
    return new Set();
  }
}

function writeSet(key, value) {
  localStorage.setItem(key, JSON.stringify([...value]));
}

function readMap(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

function writeMap(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

function slotKey(slot) {
  return `${slot.row}:${slot.col}`;
}

export default class RequirementsSidebar extends View {
  init(_props, cx) {
    this.scroll = ScrollHandle.new();
    this.revealed = null;
    this.model = null;
    this.focusedTerminal = null;
    this.branches = {};
    this.branchQueue = [];
    this.branchBusy = false;
    this.watchers = new Map();
    this.collapsed = readSet("multi-repo.collapsed");
    this.pressed = null;
    this.over = null;
    this.dock = null;
    this.dockBase = null;
    this.dockCooldown = 0;
    this.agentChanged = readMap(AGENT_CHANGED_KEY);
    this.folded = new Set();
    this.agentHover = null;
    this.agentListed = new Map();
    const panel = props()?.panel;
    this.panel = panel === "settings" || panel === "actions" || panel === "sort" ? panel : "sidebar";
    if (!checking() && this.panel === "sidebar") {
      cx.timer.after(500, (cx) => this.refreshBranches(cx));
      cx.timer.every(1500, (cx) => this.refreshBranches(cx));
      cx.timer.every(1000, (cx) => this.dockTick(cx));
      cx.timer.every(30000, (cx) => {
        this.touchAgents(Date.now());
        if (this.view() === "agents") cx.notify();
      });
    }
  }

  view() {
    return shared("multi-repo.view") === "agents" ? "agents" : "requirements";
  }

  setView(view) {
    setShared("multi-repo.view", view === "agents" ? "agents" : "requirements");
  }

  agentSort() {
    return normalizeSort(shared("agents.sort"));
  }

  touchAgents(now) {
    const rows = agents().map((agent) => ({ address: agent.address, status: agent.status }));
    const tracked = trackChanges(rows, this.agentChanged, now);
    if (!tracked.dirty) return;
    this.agentChanged = tracked.changed;
    writeMap(AGENT_CHANGED_KEY, this.agentChanged);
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

  preferences() {
    return normalizePreferences(shared(PREFERENCES_KEY));
  }

  togglePreference(key) {
    setShared(PREFERENCES_KEY, flipPreference(shared(PREFERENCES_KEY), key));
  }

  openSettings() {
    openOverlay({
      mod: "multi-repo-sidebar",
      kind: "popup",
      width: 280,
      height: 340,
      props: { panel: "settings" },
    });
  }

  closeSettings() {
    const id = props()?.overlay;
    if (id) closeOverlay(id);
  }

  selectSpace(space) {
    run("space.select", { id: space.id });
  }

  selectRequirement(requirement, cx) {
    if (!requirement.active) {
      this.selectSpace(requirement.space);
      if (this.collapsed.has(requirement.id)) this.toggleCollapsed(requirement.id, cx);
      return;
    }
    this.toggleCollapsed(requirement.id, cx);
  }

  openSpaceMenu(space) {
    openOverlay({
      mod: "menu",
      kind: "popup",
      width: 200,
      height: 260,
      props: { tab: "space", target: { id: space.id } },
    });
  }

  focusAgent(node) {
    if (node.pane) run("pane.focus", { pane: node.pane });
    else run("terminal.peek", { terminal: node.address });
  }

  toggleSidebar() {
    const width = find(layout(), "sidebar")?.size?.px;
    if (narrow()) {
      run("layout.resize", { id: "sidebar", px: shared("sidebar.width") ?? 280 });
      return;
    }
    if (width) setShared("sidebar.width", width);
    run("layout.resize", { id: "sidebar", px: window()?.platform === "macos" ? 76 : 44 });
  }

  toggleCollapsed(id, cx) {
    if (this.collapsed.has(id)) this.collapsed.delete(id);
    else this.collapsed.add(id);
    writeSet("multi-repo.collapsed", this.collapsed);
    cx.notify();
  }

  branchLine(info, t, indent, prefs) {
    if (!prefs.showBranch) return null;
    if (!info?.branch && !info?.dirty && !info?.ahead && !info?.behind) return null;
    return h_flex()
      .pl(indent)
      .pr(8)
      .h(20)
      .gap(5)
      .items_center()
      .child(
        div()
          .flex_1()
          .min_w(0)
          .truncate()
          .text_size(10.5)
          .text_color(t.dim)
          .child(info.branch || "(no branch)"),
      );
  }

  repoInfo(cwd, machine = null) {
    if (!cwd) return null;
    const entry = this.branches[cacheKey(machine, cwd)];
    if (!entry?.repoRoot) return null;
    return {
      key: `${machine ?? ""}|${entry.repoRoot}`,
      name: baseName(entry.repoRoot),
      branch: entry.branch || null,
      upstream: entry.upstream || null,
      ahead: entry.ahead ?? 0,
      behind: entry.behind ?? 0,
      staged: Boolean(entry.staged),
      unstaged: Boolean(entry.unstaged),
      stagedCount: entry.stagedCount ?? 0,
      unstagedCount: entry.unstagedCount ?? 0,
      untrackedCount: entry.untrackedCount ?? 0,
      conflictedCount: entry.conflictedCount ?? 0,
      dirty: Boolean(entry.dirty),
    };
  }

  async readBranch(request, cx) {
    const key = cacheKey(request.machine, request.cwd);
    const previous = this.branches[key];
    try {
      const [root, status] = await Promise.all([
        exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], {
          cwd: request.cwd,
          on: request.machine,
        }),
        exec("git", ["--no-optional-locks", "status", "--porcelain=v2", "--branch", "--untracked-files=normal"], {
          cwd: request.cwd,
          on: request.machine,
        }),
      ]);
      const repoRoot = parseRepoRoot(root);
      const parsed = parseGitStatus(status);
      if (!parsed) {
        this.branches[key] = { ...(previous ?? {}), checkedAt: Date.now(), error: true };
        return false;
      }
      const next = {
        repoRoot,
        branch: parsed.branch,
        upstream: parsed.upstream,
        ahead: parsed.ahead,
        behind: parsed.behind,
        staged: parsed.staged,
        unstaged: parsed.unstaged,
        stagedCount: parsed.stagedCount,
        unstagedCount: parsed.unstagedCount,
        untrackedCount: parsed.untrackedCount,
        conflictedCount: parsed.conflictedCount,
        dirty: parsed.dirty,
        checkedAt: Date.now(),
        error: false,
      };
      const changed =
        !previous ||
        ["repoRoot", "branch", "upstream", "ahead", "behind", "staged", "unstaged", "stagedCount", "unstagedCount", "untrackedCount", "conflictedCount", "dirty"].some(
          (field) => previous[field] !== next[field],
        );
      this.branches[key] = next;
      if (!request.machine && repoRoot) this.watchRepo(repoRoot, cx);
      return changed;
    } catch {
      this.branches[key] = { ...(previous ?? {}), checkedAt: Date.now(), error: true };
      return false;
    }
  }

  watchRepo(repoRoot, cx) {
    if (!repoRoot || this.watchers.has(repoRoot) || this.watchers.size >= 64) return;
    let pending;
    try {
      pending = watchFolder(repoRoot);
    } catch {
      return;
    }
    this.watchers.set(repoRoot, pending);
    cx.spawn(async (cx) => {
      let current = pending;
      try {
        for (;;) {
          await current;
          if (this.watchers.get(repoRoot) !== current) return;
          for (const [key, entry] of Object.entries(this.branches)) {
            if (entry.repoRoot === repoRoot) this.branches[key] = { ...entry, checkedAt: 0 };
          }
          this.refreshBranches(cx);
          current = watchFolder(repoRoot);
          this.watchers.set(repoRoot, current);
        }
      } catch {}
      if (this.watchers.get(repoRoot) === current) this.watchers.delete(repoRoot);
    });
  }

  refreshBranches(cx) {
    if (checking() || !this.model) return;
    const requests = [];
    for (const requirement of this.model.requirements) {
      const machine = requirement.space.machine ?? null;
      if (requirement.folder) requests.push({ machine, cwd: requirement.folder });
      for (const root of requirement.roots) {
        for (const repo of root.repos) if (repo.cwd) requests.push({ machine, cwd: repo.cwd });
      }
    }
    const due = dueRequests(requests, this.branches, Date.now());
    if (!due.length) return;
    this.branchQueue = uniqueRequests([...this.branchQueue, ...due]);
    if (this.branchBusy) return;
    this.branchBusy = true;
    cx.spawn(async (cx) => {
      let changed = false;
      try {
        while (this.branchQueue.length) {
          const batch = nextBatch(this.branchQueue, 6);
          const results = await Promise.all(batch.map((request) => this.readBranch(request, cx)));
          if (results.some(Boolean)) changed = true;
        }
      } finally {
        this.branchBusy = false;
        if (changed) cx.notify();
      }
    });
  }

  dockAgentChildren(address) {
    const currentTerminals = terminals();
    const byId = new Map(currentTerminals.map((terminal) => [normalizeId(terminal.address), terminal]));
    const parent = byId.get(normalizeId(address));
    if (!parent) return;
    const space = spaceFromChain(parent, byId);
    if (!space) return;
    const children = dockableChildren(currentTerminals, panes(), parent.address);
    if (!children.length) return;

    const key = normalizeId(parent.address);
    const off = readMap(DOCK_OFF_KEY);
    if (off[key]) {
      delete off[key];
      writeMap(DOCK_OFF_KEY, off);
    }
    this.dockBase = this.dockBase ?? new Set();
    for (const child of children) this.dockBase.delete(child);

    const docked = readMap(DOCKED_KEY);
    if (docked[key]) this.relayoutAgentGroup(key, children);
    else this.startDock({ parent: key, space, tab: null, children });
  }

  relayoutAgentGroup(parent, extra = []) {
    const key = normalizeId(parent);
    const tab = readMap(DOCKED_KEY)[key];
    if (!tab) return;
    const tabId = normalizeId(tab);
    const children = panes()
      .filter((pane) => normalizeId(pane.tab) === tabId && pane.terminal)
      .map((pane) => String(pane.terminal));
    for (const address of extra) if (!children.includes(address)) children.push(address);
    if (!children.length) return;
    this.dock = {
      mode: "relayout",
      parent: key,
      tab: tabId,
      children,
      plan: gridPlan(children.length, this.preferences().dockColumns),
      index: 0,
      slots: {},
      waiting: null,
      waitingStep: null,
      waitUntil: 0,
      fails: 0,
      startedAt: Date.now(),
      focus: focused(),
      spacerPane: null,
      spacerTerminal: null,
      beforePanes: new Set(),
      phase: "split",
      spacerDropped: false,
    };
  }

  openAgentMenu(node) {
    openOverlay({
      mod: "multi-repo-sidebar",
      kind: "popup",
      width: 260,
      height: 118,
      props: { panel: "actions", terminal: node.address },
    });
  }

  shownTab() {
    const space = spaces().find((candidate) => candidate.active);
    const tab = (space?.tabs ?? []).find((candidate) => candidate.active);
    return tab ? normalizeId(tab.id) : null;
  }

  equalizeTick() {
    const grids = readMap(GRIDS_KEY);
    const tabs = new Set(
      spaces().flatMap((space) => (space.tabs ?? []).map((tab) => normalizeId(tab.id))),
    );
    let pruned = false;
    for (const key of Object.keys(grids)) {
      if (!tabs.has(key)) {
        delete grids[key];
        pruned = true;
      }
    }
    if (pruned) writeMap(GRIDS_KEY, grids);

    const shown = this.shownTab();
    if (!shown) return;
    const spec = grids[shown];
    if (!spec || !Array.isArray(spec.rows) || !spec.rows.length) return;

    const currentTerminals = terminals();
    const currentPanes = panes();
    if (currentPanes.some((pane) => normalizeId(pane.tab) === shown && pane.zoomed)) return;

    const byAddress = new Map(
      currentTerminals.map((terminal) => [normalizeId(terminal.address), terminal]),
    );
    const cols = new Map();
    const lines = new Map();
    for (const row of spec.rows) {
      for (const address of row) {
        const terminal = byAddress.get(normalizeId(address));
        if (!terminal) {
          delete grids[shown];
          writeMap(GRIDS_KEY, grids);
          return;
        }
        cols.set(address, Number(terminal.cols) || 0);
        lines.set(address, Number(terminal.rows) || 0);
      }
    }

    this.learnResize(shown, spec, cols, lines);

    const width = widthFix(spec.rows, cols);
    const height = heightFix(spec.rows, lines);
    if (!width && !height) return;

    const grow = width ? width.delta > 0 : height.delta > 0;
    const sizeAddress = width
      ? spec.rows[width.row][width.index]
      : spec.rows[height.index][0];
    const handleAddress = width
      ? spec.rows[width.row][width.index + (grow ? 0 : 1)]
      : spec.rows[height.index + (grow ? 0 : 1)]?.[0];
    const delta = width ? width.delta : height.delta;
    if (!sizeAddress || !handleAddress || !delta) return;

    const paneOf = (address) =>
      currentPanes.find(
        (candidate) =>
          normalizeId(candidate.terminal) === normalizeId(address) &&
          normalizeId(candidate.tab) === shown,
      )?.pane;
    const handle = paneOf(handleAddress);
    if (!handle) return;

    const pxPer = width ? spec.pxCol ?? 8 : spec.pxRow ?? 17;
    const px = Math.min(200, Math.abs(resizePx(delta, pxPer)));
    if (!px) return;
    spec.pending = {
      kind: width ? "col" : "row",
      address: sizeAddress,
      px,
      delta,
      before: (width ? cols : lines).get(sizeAddress) ?? 0,
    };
    grids[shown] = spec;
    writeMap(GRIDS_KEY, grids);
    run("pane.resize", {
      direction: width ? (grow ? "right" : "left") : grow ? "down" : "up",
      pane: handle,
      px,
    });
  }

  learnResize(shown, spec, cols, lines) {
    const pending = spec.pending;
    if (!pending) return;
    spec.pending = null;
    const after = (pending.kind === "col" ? cols : lines).get(pending.address);
    const before = Number(pending.before) || 0;
    const actual = Number(after) - before;
    if (Number.isFinite(actual) && actual !== 0) {
      const same = Math.sign(actual) === Math.sign(Number(pending.delta) || 0);
      const per = Math.abs((pending.px ?? 0) / actual);
      if (same && per > 0) {
        if (pending.kind === "col") spec.pxCol = Math.min(30, Math.max(3, per));
        else spec.pxRow = Math.min(60, Math.max(8, per));
      } else if (pending.kind === "col") {
        spec.pxCol = Math.max(3, (spec.pxCol ?? 8) * 0.6);
      } else {
        spec.pxRow = Math.max(8, (spec.pxRow ?? 17) * 0.6);
      }
    }
    const grids = readMap(GRIDS_KEY);
    grids[shown] = spec;
    writeMap(GRIDS_KEY, grids);
  }

  dockTick(cx) {
    if (checking()) return;

    const request = shared("multi-repo.dockRequest");
    if (request?.terminal && Date.now() - Number(request.at) < 15000) {
      setShared("multi-repo.dockRequest", null);
      if (!this.dock) this.dockAgentChildren(String(request.terminal));
      return;
    }

    const relayout = shared("multi-repo.relayoutRequest");
    if (relayout?.parent && Date.now() - Number(relayout.at) < 15000) {
      setShared("multi-repo.relayoutRequest", null);
      if (!this.dock) this.relayoutAgentGroup(String(relayout.parent));
      return;
    }

    if (!this.preferences().autoDock) return;
    if (this.dock) {
      this.stepDock(cx);
      return;
    }

    const currentSpaces = spaces();
    const currentTerminals = terminals();
    const currentPanes = panes();
    const docked = readMap(DOCKED_KEY);
    const adopted = adoptDockedTabs({
      spaces: currentSpaces,
      terminals: currentTerminals,
      panes: currentPanes,
      docked,
    });
    if (JSON.stringify(adopted) !== JSON.stringify(docked)) writeMap(DOCKED_KEY, adopted);
    const off = readMap(DOCK_OFF_KEY);
    const groups = dockGroups({ terminals: currentTerminals, panes: currentPanes, docked: adopted, off });

    // Children that existed before the mod started are not moved.
    if (!this.dockBase) {
      this.dockBase = new Set(groups.flatMap((group) => group.children));
      return;
    }

    const records = reconcileDocks(
      { spaces: currentSpaces, terminals: currentTerminals, docked: adopted, off },
      groups,
    );
    if (JSON.stringify(records.docked) !== JSON.stringify(docked)) writeMap(DOCKED_KEY, records.docked);
    if (JSON.stringify(records.off) !== JSON.stringify(off)) writeMap(DOCK_OFF_KEY, records.off);

    if (Date.now() - this.dockCooldown < 3000) return;
    for (const group of groups) {
      const children = group.children.filter((address) => !this.dockBase.has(address));
      if (!children.length) continue;
      const tab = records.docked[group.parent] ?? null;
      if (tab) this.relayoutAgentGroup(group.parent, children);
      else this.startDock({ ...group, tab: null, children });
      return;
    }

    this.equalizeTick();
  }

  startDock(group) {
    const tabId = group.tab ? normalizeId(group.tab) : null;
    if (tabId) {
      const inTab = panes().filter((pane) => normalizeId(pane.tab) === tabId);
      const anchor = inTab[inTab.length - 1]?.pane ?? null;
      if (!anchor) return;
      this.dock = {
        mode: "append",
        parent: group.parent,
        tab: tabId,
        anchor,
        children: group.children,
        index: 0,
        waiting: null,
        waitUntil: 0,
        fails: 0,
        startedAt: Date.now(),
        focus: focused(),
      };
      return;
    }

    const space = spaces().find((candidate) => normalizeId(candidate.id) === normalizeId(group.space));
    const sequence = nextGroupSequence(space?.tabs ?? [], readMap(DOCK_SEQ_KEY)[group.space]);
    const seqs = readMap(DOCK_SEQ_KEY);
    seqs[group.space] = sequence;
    writeMap(DOCK_SEQ_KEY, seqs);
    const name = groupName(sequence);
    const before = new Set((space?.tabs ?? []).map((tab) => normalizeId(tab.id)));
    this.dock = {
      mode: "create",
      parent: group.parent,
      space: group.space,
      name,
      before,
      tab: null,
      spacer: null,
      spacerPane: null,
      spacerDropped: false,
      children: group.children,
      plan: gridPlan(group.children.length, this.preferences().dockColumns),
      index: 0,
      slots: {},
      waiting: null,
      waitingStep: null,
      waitUntil: 0,
      fails: 0,
      startedAt: Date.now(),
      focus: focused(),
    };
    run("tab.new", { name, space: group.space, focus: false });
  }

  stepDock(cx) {
    const dock = this.dock;
    if (!dock) return;
    const currentPanes = panes();
    const paneOf = (terminal) =>
      currentPanes.find(
        (pane) =>
          normalizeId(pane.terminal) === normalizeId(terminal) &&
          (dock.mode !== "append" || normalizeId(pane.tab) === dock.tab),
      )?.pane ?? null;

    if (dock.mode === "relayout" && !dock.waiting) {
      const tabPanes = currentPanes.filter((pane) => normalizeId(pane.tab) === dock.tab);
      if (dock.phase === "split") {
        const last = tabPanes[tabPanes.length - 1]?.pane ?? null;
        if (!last) {
          this.abortDock(false);
          return;
        }
        dock.beforePanes = new Set(tabPanes.map((pane) => pane.pane));
        run("pane.split", { direction: "down", pane: last });
        dock.phase = "spacer";
        dock.startedAt = Date.now();
        return;
      }
      if (dock.phase === "spacer") {
        const fresh = tabPanes.find((pane) => !dock.beforePanes.has(pane.pane));
        if (!fresh) {
          if (Date.now() - dock.startedAt > 5000) this.abortDock(false);
          return;
        }
        dock.spacerPane = fresh.pane;
        dock.spacerTerminal = fresh.terminal;
        dock.phase = "close";
        dock.startedAt = Date.now();
        return;
      }
      if (dock.phase === "close") {
        const old = tabPanes.filter((pane) => pane.pane !== dock.spacerPane);
        if (old.length) {
          for (const pane of old) if (pane.terminal) run("terminal.park", { terminal: pane.terminal });
          dock.startedAt = Date.now();
          return;
        }
        dock.phase = "grid";
        dock.startedAt = Date.now();
        return;
      }
    }

    if (dock.mode === "create" && !dock.tab) {
      const space = spaces().find((candidate) => normalizeId(candidate.id) === normalizeId(dock.space));
      const fresh = (space?.tabs ?? []).filter((tab) => !dock.before.has(normalizeId(tab.id)));
      const found = fresh.find((tab) => tab.name === dock.name) ?? (fresh.length === 1 ? fresh[0] : null);
      if (!found) {
        if (Date.now() - dock.startedAt > 5000) this.abortDock(false);
        return;
      }
      dock.tab = normalizeId(found.id);
      const tabPanes = currentPanes.filter((pane) => normalizeId(pane.tab) === dock.tab);
      dock.spacerPane = tabPanes[0]?.pane ?? null;
      dock.spacer = tabPanes[0]?.terminal ?? null;
      dock.startedAt = Date.now();
      if (!dock.spacerPane) return;
    }

    if (dock.waiting) {
      const pane = paneOf(dock.waiting);
      if (pane) {
        if (dock.mode === "append") dock.anchor = pane;
        else dock.slots[slotKey(dock.waitingStep)] = pane;
        dock.waiting = null;
        dock.waitingStep = null;
        dock.fails = 0;
      } else if (Date.now() > dock.waitUntil) {
        dock.fails += 1;
        if (dock.fails >= 2) {
          this.abortDock(true);
          return;
        }
        dock.waitUntil = Date.now() + 3000;
        return;
      } else {
        return;
      }
    }

    if ((dock.mode === "create" || dock.mode === "relayout") && dock.spacerPane && !dock.spacerDropped) {
      if (dock.index > 0) {
        run("pane.close", { pane: dock.spacerPane });
        dock.spacerDropped = true;
        return;
      }
    }

    if (dock.mode === "append") {
      if (dock.index >= dock.children.length) {
        this.finishDock(cx);
        return;
      }
      const terminal = dock.children[dock.index];
      if (!terminal) {
        dock.index += 1;
        return;
      }
      const landed = paneOf(terminal);
      if (landed) {
        dock.anchor = landed;
        dock.index += 1;
        return;
      }
      if (focused()?.pane !== dock.anchor) run("pane.focus", { pane: dock.anchor });
      run("terminal.keep", { terminal, place: "down" });
      dock.waiting = terminal;
      dock.waitUntil = Date.now() + 3000;
      dock.index += 1;
      return;
    }

    if (!dock.spacerPane) return;
    if (dock.index >= dock.plan.length) {
      this.finishDock(cx);
      return;
    }

    const step = dock.plan[dock.index];
    const anchor = step.anchor ? dock.slots[slotKey(step.anchor)] : dock.spacerPane;
    if (!anchor) return;
    const terminal = dock.children[step.child];
    if (!terminal) {
      dock.index += 1;
      return;
    }

    const landed = paneOf(terminal);
    if (landed) {
      dock.slots[slotKey(step)] = landed;
      dock.index += 1;
      return;
    }

    if (focused()?.pane !== anchor) run("pane.focus", { pane: anchor });
    run("terminal.keep", { terminal, place: step.direction });
    dock.waiting = terminal;
    dock.waitingStep = step;
    dock.waitUntil = Date.now() + 3000;
    dock.index += 1;
  }

  finishDock(cx) {
    const dock = this.dock;
    if (!dock) return;
    if (dock.mode === "create") {
      const docked = readMap(DOCKED_KEY);
      docked[dock.parent] = dock.tab;
      writeMap(DOCKED_KEY, docked);
      if (dock.spacerPane && !dock.spacerDropped) run("pane.close", { pane: dock.spacerPane });
    }
    const grids = readMap(GRIDS_KEY);
    if (dock.mode === "create" || dock.mode === "relayout") {
      grids[normalizeId(dock.tab)] = {
        rows: planRows(dock.plan, dock.children),
        columns: this.preferences().dockColumns,
        pxCol: 8,
        pxRow: 17,
        pending: null,
      };
      writeMap(GRIDS_KEY, grids);
    } else if (grids[normalizeId(dock.tab)]) {
      delete grids[normalizeId(dock.tab)];
      writeMap(GRIDS_KEY, grids);
    }
    const focus = dock.focus;
    this.dock = null;
    this.dockCooldown = Date.now();
    this.markDocked(dock.children);
    if (focus?.pane && panes().some((pane) => pane.pane === focus.pane)) run("pane.focus", { pane: focus.pane });
    cx.notify();
  }

  abortDock(dismiss) {
    const dock = this.dock;
    this.dock = null;
    if (!dock) return;
    this.dockCooldown = Date.now();
    this.markDocked(dock.children);
    if (dismiss && dock.mode !== "relayout") {
      const off = readMap(DOCK_OFF_KEY);
      off[dock.parent] = Date.now();
      writeMap(DOCK_OFF_KEY, off);
    }
    const focus = dock.focus;
    if (focus?.pane && panes().some((pane) => pane.pane === focus.pane)) run("pane.focus", { pane: focus.pane });
  }

  markDocked(addresses) {
    this.dockBase = this.dockBase ?? new Set();
    for (const address of addresses) this.dockBase.add(address);
  }

  render(_cx) {
    const t = theme();
    if (this.panel === "settings") return this.settings(t);
    if (this.panel === "actions") return this.actions(t);
    if (this.panel === "sort") return this.sortMenu(t);
    const focus = focused();
    this.focusedTerminal = focus?.terminal ?? focus?.agent ?? null;
    if (this.view() === "agents") return this.agentsPanel(t, focus);
    this.prefs = this.preferences();
    const model = buildRequirements({
      spaces: spaces(),
      agents: agents(),
      terminals: terminals(),
      panes: panes(),
      resolveRepo: (cwd, space) => this.repoInfo(cwd, space?.machine ?? null),
      homeFolder: home(),
    });
    this.model = model;
    setAgentOrder(model.order);
    if (narrow()) return this.rail(t, model);
    return this.full(t, model);
  }

  settings(t) {
    const prefs = this.preferences();
    return v_flex()
      .id("multi-repo-settings")
      .size_full()
      .p(6)
      .gap(2)
      .text_color(t.foreground)
      .child(
        h_flex()
          .h(28)
          .px(4)
          .items_center()
          .justify_between()
          .child(div().text_size(12).font_medium().child("侧边栏显示"))
          .child(
            div()
              .id("multi-repo-settings-close")
              .size(20)
              .flex_none()
              .flex()
              .items_center()
              .justify_center()
              .rounded(4)
              .text_size(13)
              .text_color(t.dim)
              .cursor_pointer()
              .hover((style) => style.bg(t.hover).text_color(t.foreground))
              .on_click(() => this.closeSettings())
              .child("×"),
          ),
      )
      .children(
        PREFERENCE_TOGGLES.map(({ key, label, description }) =>
          ToggleRow({
            id: `multi-repo-pref-${key}`,
            label,
            description,
            value: prefs[key],
            onClick: () => this.togglePreference(key),
          }),
        ),
      )
      .child(
        h_flex()
          .id("multi-repo-dock-columns")
          .min_h(36)
          .py(4)
          .px(6)
          .gap(8)
          .rounded(6)
          .items_center()
          .child(
            v_flex()
              .flex_1()
              .min_w(0)
              .gap(1)
              .child(div().text_size(12).text_color(t.foreground).child("每个 tab 的 pane 列数"))
              .child(div().text_size(10).text_color(t.dim).child("自动停靠时使用的网格列数")),
          )
          .child(this.stepButton("multi-repo-dock-columns-minus", "−", () => this.setDockColumns(prefs.dockColumns - 1)))
          .child(div().w(18).text_center().text_size(12).text_color(t.foreground).child(String(prefs.dockColumns)))
          .child(this.stepButton("multi-repo-dock-columns-plus", "+", () => this.setDockColumns(prefs.dockColumns + 1))),
      )
      .child(
        h_flex()
          .id("multi-repo-open-layout-settings")
          .h(30)
          .px(4)
          .gap(6)
          .rounded(6)
          .items_center()
          .cursor_pointer()
          .hover((style) => style.bg(t.hover))
          .on_click(() => {
            this.closeSettings();
            run("app.settings", { section: "look" });
          })
          .child(Icon("folder", 12).text_color(t.muted))
          .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.muted).child("在 Herdr 设置中切换布局"))
          .child(div().text_size(11).text_color(t.dim).child("›")),
      )
      .child(div().px(4).pt(2).text_size(10).text_color(t.dim).child("设置保存在 shared.json"))
      .child(
        div()
          .px(4)
          .pt(2)
          .text_size(10)
          .text_color(t.dim)
          .child(`Agents 视图排序：${this.agentSort() === "priority" ? "按优先级" : "按需求分组"}`),
      );
  }

  setDockColumns(value) {
    const prefs = this.preferences();
    setShared(PREFERENCES_KEY, { ...prefs, dockColumns: clampDockColumns(value) });
  }

  stepButton(id, label, onClick) {
    const t = theme();
    return div()
      .id(id)
      .size(18)
      .flex_none()
      .rounded(4)
      .border(1)
      .border_color(t.border)
      .flex()
      .items_center()
      .justify_center()
      .text_size(11)
      .text_color(t.dim)
      .cursor_pointer()
      .hover((style) => style.bg(t.hover).text_color(t.foreground))
      .on_click(onClick)
      .child(label);
  }

  actions(t) {
    const address = String(props()?.terminal ?? "");
    const count = dockableChildren(terminals(), panes(), address).length;
    const group = dockedGroup({
      spaces: spaces(),
      terminals: terminals(),
      panes: panes(),
      docked: readMap(DOCKED_KEY),
      address,
    });
    const arrange = group && group.children.length >= 2 ? group : null;
    return v_flex()
      .id("multi-repo-actions")
      .size_full()
      .p(4)
      .gap(2)
      .text_color(t.foreground)
      .child(
        h_flex()
          .h(26)
          .px(4)
          .items_center()
          .justify_between()
          .child(div().text_size(12).font_medium().child("Agent"))
          .child(
            div()
              .id("multi-repo-actions-close")
              .size(20)
              .flex_none()
              .flex()
              .items_center()
              .justify_center()
              .rounded(4)
              .text_size(13)
              .text_color(t.dim)
              .cursor_pointer()
              .hover((style) => style.bg(t.hover).text_color(t.foreground))
              .on_click(() => this.closeSettings())
              .child("×"),
          ),
      )
      .when(Boolean(arrange), (el) =>
        el.child(
          h_flex()
            .id("multi-repo-relayout")
            .h(30)
            .px(4)
            .gap(6)
            .rounded(6)
            .items_center()
            .cursor_pointer()
            .hover((style) => style.bg(t.hover))
            .on_click(() => this.requestRelayout(arrange.parent))
            .child(Icon("branch", 12).text_color(t.accent))
            .child(
              div()
                .flex_1()
                .min_w(0)
                .truncate()
                .text_size(11.5)
                .text_color(t.foreground)
                .child(`重新排列子Agent(${arrange.children.length})`),
            ),
        ),
      )
      .child(
        h_flex()
          .id("multi-repo-dock-children")
          .h(30)
          .px(4)
          .gap(6)
          .rounded(6)
          .items_center()
          .when(count > 0, (el) =>
            el
              .cursor_pointer()
              .hover((style) => style.bg(t.hover))
              .on_click(() => this.requestDock(address)),
          )
          .child(Icon("plus", 12).text_color(count ? t.accent : t.dim))
          .child(
            div()
              .flex_1()
              .min_w(0)
              .truncate()
              .text_size(11.5)
              .text_color(count ? t.foreground : t.dim)
              .child(count ? `停靠子 agent（${count}）` : "没有待停靠的子 agent"),
          ),
      );
  }

  requestDock(address) {
    setShared("multi-repo.dockRequest", { terminal: address, at: Date.now() });
    this.closeSettings();
  }

  requestRelayout(parent) {
    setShared("multi-repo.relayoutRequest", { parent, at: Date.now() });
    this.closeSettings();
  }

  header(t, requirementCount, agentCount) {
    const view = this.view();
    const sort = this.agentSort();
    const tab = (id, label, active, count, onClick) =>
      h_flex()
        .id(id)
        .h(22)
        .px(7)
        .gap(4)
        .rounded(6)
        .items_center()
        .cursor_pointer()
        .when(active, (el) => el.bg(t.selected))
        .when(!active, (el) => el.hover((style) => style.bg(t.hover)))
        .on_click(onClick)
        .child(div().text_size(11.5).font_medium().text_color(active ? t.foreground : t.dim).child(label))
        .when(count > 0, (el) => el.child(CountPill(count)));
    return h_flex()
      .h(40)
      .flex_none()
      .px(12)
      .pb(4)
      .items_center()
      .justify_between()
      .child(
        h_flex()
          .gap(2)
          .items_center()
          .child(tab("view-requirements", "需求", view === "requirements", requirementCount, () => this.setView("requirements")))
          .child(tab("view-agents", "Agents", view === "agents", agentCount, () => this.setView("agents"))),
      )
      .child(
        h_flex()
          .gap(2)
          .items_center()
          .when(view === "agents", (el) =>
            el.child(
              IconButton({
                id: "agents-sort",
                icon: sort === "priority" ? "clock" : "layers",
                label: `排序 Agents：${sort === "priority" ? "按优先级" : "按需求分组"}`,
                onClick: () => this.openSortMenu(),
              }),
            ),
          )
          .when(view === "requirements", (el) =>
            el.child(
              IconButton({
                id: "requirements-new-space",
                icon: "plus",
                label: "New requirement space",
                onClick: () => run("space.new"),
              }),
            ),
          )
          .child(
            IconButton({
              id: "requirements-settings",
              icon: "settings",
              label: "Sidebar settings",
              onClick: () => this.openSettings(),
            }),
          ),
      );
  }

  sortMenu(t) {
    const on = this.agentSort();
    return v_flex()
      .id("multi-repo-sort")
      .w_full()
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .child(div().px(8).pt(4).pb(6).text_size(11).text_color(t.dim).child("排序 Agents"))
      .children(
        SORTS.map((sort) =>
          h_flex()
            .id(`sort-${sort.id}`)
            .h(31)
            .px(8)
            .gap(9)
            .rounded(7)
            .items_center()
            .text_color(t.foreground)
            .hover((style) => style.bg(t.hover))
            .on_click(() => {
              setShared("agents.sort", sort.id);
              const id = props()?.overlay;
              if (id) closeOverlay(id);
            })
            .child(Icon(sort.icon, 14).text_color(t.muted))
            .child(div().flex_1().child(sort.label))
            .when(sort.id === on, (el) => el.child(Icon("check", 14).text_color(t.foreground))),
        ),
      );
  }

  agentsPanel(t, focus) {
    this.model = null;
    const now = Date.now();
    const data = collectAgents({
      agents: agents(),
      terminals: terminals(),
      spaces: spaces(),
      panes: panes(),
      focused: focus,
    });
    this.agentListed = data.listed;
    this.touchAgents(now);
    const groups = groupRows(data.rows, this.agentSort(), this.agentChanged);
    const display = groups.flatMap((group) => group.members);
    setAgentOrder(display.map((row) => row.address));
    if (narrow()) return this.agentsRail(t, display);
    return this.agentsFull(t, data, groups, now);
  }

  agentsFull(t, data, groups, now) {
    const byPriority = this.agentSort() === "priority";
    const rows = groups.flatMap((group) => [
      this.groupHeader(t, group, byPriority),
      ...(this.folded.has(group.id) ? [] : group.members.flatMap((agent) => this.agentRows(t, agent, byPriority, now))),
    ]);
    return v_flex()
      .id("multi-repo-agents")
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .text_size(13)
      .child(this.header(t, spaces().length, data.listed.size))
      .when(data.rows.length === 0, (el) =>
        el.child(div().px(12).pt(4).text_size(12).text_color(t.dim).child("暂无 agent 状态。Agent 上报状态后会出现在这里。")),
      )
      .child(
        v_flex()
          .id("agents-list")
          .flex_1()
          .min_h(0)
          .px(8)
          .pb(10)
          .overflow_y_scrollbar()
          .mode("always")
          .children(rows),
      );
  }

  groupHeader(t, group, byPriority) {
    const open = !this.folded.has(group.id);
    const top = group.members.reduce((best, agent) => (rankOf(agent.status) > rankOf(best) ? agent.status : best), null);
    return h_flex()
      .id(group.id)
      .h(28)
      .flex_none()
      .px(8)
      .pt(6)
      .gap(6)
      .items_center()
      .text_size(11)
      .font_medium()
      .cursor_pointer()
      .hover((style) => style.text_color(t.foreground))
      .on_click((_event, cx) => {
        open ? this.folded.add(group.id) : this.folded.delete(group.id);
        cx.notify();
      })
      .child(div().truncate().text_color(t[group.status] ?? t.dim).child(group.label))
      .when(byPriority || !open, (el) => el.child(div().text_color(t.dim).child(String(group.members.length))))
      .child(div().flex_1())
      .when(!open, (el) =>
        el
          .when(!byPriority && top && top !== "idle", (inner) => inner.child(AgentStatus(t, top, true)))
          .child(Icon("chevron-right", 11).text_color(t.dim)),
      );
  }

  agentRows(t, agent, byPriority, now) {
    const rows = [this.agentRow(t, agent, byPriority, now)];
    if (!this.folded.has(agent.address)) {
      for (const sub of agent.subs) rows.push(this.subAgentRow(t, sub, byPriority));
    }
    return rows;
  }

  agentRow(t, agent, byPriority, now) {
    const icon = ProgramIcon(agent.program, 16);
    const full = byPriority || agent.pinned;
    const name = full ? agent.spaceName || agent.label : (agent.detail ?? agent.label);
    const idle = agent.status === "idle" && !agent.focused;
    const since = this.agentChanged[agent.address]?.at ?? 0;
    const pinned = agent.pinned;
    return h_flex()
      .id(`agent-${agent.address}`)
      .h(30)
      .flex_none()
      .px(8)
      .gap(9)
      .rounded(8)
      .items_center()
      .when(agent.focused, (el) => el.bg(t.selected))
      .cursor_pointer()
      .hover((style) => style.bg(t.hover))
      .on_hover((on, cx) => {
        if (on) this.agentHover = agent.address;
        else if (this.agentHover === agent.address) this.agentHover = null;
        cx.notify();
      })
      .on_click(() => run("pane.focus", { pane: agent.pane }))
      .on_mouse_down("right", () => this.openAgentMenu(agent))
      .when(Boolean(icon), (el) =>
        el.child(
          div()
            .id(`agent-fold-${agent.address}`)
            .when(agent.subs.length > 0, (inner) =>
              inner.on_click((_event, cx) => {
                cx.stop_propagation();
                this.folded.has(agent.address) ? this.folded.delete(agent.address) : this.folded.add(agent.address);
                cx.notify();
              }),
            )
            .child(icon),
        ),
      )
      .child(
        h_flex()
          .flex_1()
          .min_w(0)
          .gap(5)
          .items_center()
          .child(div().min_w(0).max_w(full && agent.detail ? 120 : 200).truncate().text_color(idle ? t.muted : t.foreground).child(name))
          .when(full && Boolean(agent.detail), (el) =>
            el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`· ${agent.detail}`)),
          ),
      )
      .when(Boolean(agent.machine), (el) => el.child(div().text_size(10).text_color(t.dim).child(agent.machine)))
      .when(agent.subs.length > 0, (el) => el.child(this.foldButton(t, agent)))
      .when(this.agentHover === agent.address, (el) =>
        el.child(
          div()
            .id(`agent-pin-${agent.address}`)
            .flex_none()
            .p(2)
            .rounded(4)
            .text_color(t.dim)
            .cursor_pointer()
            .tooltip(pinned ? "取消置顶" : "置顶")
            .hover((style) => style.bg(t.hover).text_color(t.foreground))
            .on_click((_event, cx) => {
              cx.stop_propagation();
              run("terminal.pin", { terminal: agent.address, pinned: !pinned });
              this.agentHover = null;
              cx.notify();
            })
            .child(Icon(pinned ? "pin-off" : "pin", 13)),
        ),
      )
      .when(this.agentHover !== agent.address && since > 0, (el) =>
        el.child(div().flex_none().text_size(11).text_color(t.dim).child(formatDuration(now - since))),
      )
      .child(AgentStatus(t, agent.status, byPriority && !pinned));
  }

  foldButton(t, agent) {
    const statuses = agent.subs.map((sub) => kidStatus(sub.t, this.agentListed));
    const top = statuses.reduce((best, status) => (rankOf(status) > rankOf(best) ? status : best), null);
    const open = !this.folded.has(agent.address);
    return div()
      .id(`agent-fold-count-${agent.address}`)
      .h(18)
      .px(3)
      .gap(3)
      .flex()
      .items_center()
      .rounded(4)
      .text_size(11)
      .text_color(open ? t.dim : (t[top] ?? t.dim))
      .cursor_pointer()
      .hover((style) => style.bg(t.hover).text_color(t.foreground))
      .on_click((_event, cx) => {
        cx.stop_propagation();
        open ? this.folded.add(agent.address) : this.folded.delete(agent.address);
        cx.notify();
      })
      .child(Icon(open ? "chevron-down" : "chevron-right", 11))
      .when(!open, (el) => el.child(String(agent.subs.length)));
  }

  subAgentRow(t, sub, byPriority) {
    const terminal = sub.t;
    const status = kidStatus(terminal, this.agentListed);
    const icon = ProgramIcon(terminal.program, 14);
    const active = terminal.address === this.focusedTerminal;
    const listed = this.agentListed.has(terminal.address);
    return h_flex()
      .id(`sub-${terminal.address}`)
      .h(26)
      .flex_none()
      .pl(8)
      .pr(8)
      .gap(6)
      .rounded(8)
      .items_center()
      .when(active, (el) => el.bg(t.selected))
      .hover((style) => style.bg(t.hover))
      .on_click(() =>
        listed ? run("pane.focus", { terminal: terminal.address }) : run("terminal.peek", { terminal: terminal.address }),
      )
      .children(sub.lines.map((line) => Rail(line, 8)))
      .when(Boolean(icon), (el) => el.child(icon))
      .child(
        div()
          .flex_1()
          .min_w(0)
          .truncate()
          .text_size(12.5)
          .text_color(active ? t.foreground : t.muted)
          .child(terminal.name || terminal.template || terminal.program?.name || terminal.address),
      )
      .child(AgentStatus(t, status, byPriority));
  }

  agentsRail(t, display) {
    return v_flex()
      .id("agents-rail")
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .items_center()
      .child(
        v_flex()
          .flex_1()
          .min_h(0)
          .pt(6)
          .gap(2)
          .items_center()
          .overflow_y_scrollbar()
          .mode("always")
          .children(
            display.map((agent, index) =>
              h_flex()
                .id(`rail-agent-${agent.address}`)
                .w(32)
                .h(26)
                .flex_none()
                .gap(2)
                .justify_center()
                .items_center()
                .rounded(6)
                .when(agent.focused, (el) => el.bg(t.selected))
                .hover((style) => style.bg(t.hover))
                .on_click(() => run("pane.focus", { pane: agent.pane }))
                .tooltip(`${agent.label}${agent.spaceName ? ` · ${agent.spaceName}` : ""}`)
                .child(div().text_size(10).text_color(agent.focused ? t.foreground : t.dim).child(String(index + 1)))
                .child(AgentStatus(t, agent.status, true)),
            ),
          ),
      )
      .child(this.railFooter(t));
  }

  railFooter(t) {
    const view = this.view();
    const button = (id, label, active, onClick) =>
      div()
        .id(id)
        .size(22)
        .flex_none()
        .rounded(4)
        .flex()
        .items_center()
        .justify_center()
        .text_size(11)
        .text_color(active ? t.foreground : t.dim)
        .when(active, (el) => el.bg(t.selected))
        .cursor_pointer()
        .hover((style) => style.bg(t.hover).text_color(t.foreground))
        .on_click(onClick)
        .child(label);
    return h_flex()
      .flex_none()
      .pb(4)
      .gap(2)
      .items_center()
      .child(button("rail-view-requirements", "≡", view === "requirements", () => this.setView("requirements")))
      .child(button("rail-view-agents", "A", view === "agents", () => this.setView("agents")))
      .child(
        div()
          .id("requirements-expand")
          .size(22)
          .flex_none()
          .flex()
          .items_center()
          .justify_center()
          .text_size(13)
          .text_color(t.dim)
          .cursor_pointer()
          .hover((style) => style.text_color(t.foreground))
          .on_click(() => this.toggleSidebar())
          .child("»"),
      );
  }

  full(t, model) {
    const activeIndex = model.requirements.findIndex((requirement) => requirement.active);
    const active = model.requirements[activeIndex]?.id;
    if (active && active !== this.revealed) {
      this.revealed = active;
      if (activeIndex >= 0) this.scroll.scroll_to_item(activeIndex);
    }
    return v_flex()
      .id("multi-repo-sidebar")
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .text_size(13)
      .child(this.header(t, model.requirements.length, agents().length))
      .child(
        v_flex()
          .id("requirements-list")
          .flex_1()
          .min_h(0)
          .px(8)
          .pb(10)
          .overflow_y_scrollbar()
          .mode("always")
          .track_scroll(this.scroll)
          .children(model.requirements.map((requirement) => this.requirement(requirement, t))),
      );
  }

  requirement(requirement, t) {
    const collapsed = this.collapsed.has(requirement.id);
    const prefs = this.prefs ?? normalizePreferences();
    const workspaceBranch = this.branchLine(requirement.workspace, t, 8, prefs);
    const index = (this.model?.requirements ?? []).findIndex((candidate) => candidate.id === requirement.id);
    const fromIndex = this.pressed === null
      ? -1
      : (this.model?.requirements ?? []).findIndex((candidate) => candidate.id === this.pressed);
    return v_flex()
      .id(`requirement-${requirement.id}`)
      .flex_none()
      .pb(3)
      .child(
        h_flex()
          .id(`requirement-row-${requirement.id}`)
          .relative()
          .h(28)
          .px(8)
          .gap(7)
          .rounded(7)
          .items_center()
          .cursor_pointer()
          .when(requirement.active, (el) => el.bg(t.selected))
          .when(!requirement.active, (el) => el.hover((style) => style.bg(t.hover)))
          .when(this.pressed === requirement.id && this.over !== requirement.id, (el) => el.opacity(0.5))
          .when(this.pressed !== null && this.over === requirement.id && this.pressed !== requirement.id, (el) =>
            el.child(
              div()
                .absolute()
                .left(0)
                .right(0)
                .h(2)
                .bg(t.accent)
                .when(fromIndex < index, (line) => line.bottom(0))
                .when(fromIndex > index, (line) => line.top(0)),
            ),
          )
          .on_mouse_down("left", () => {
            this.pressed = requirement.id;
            this.over = requirement.id;
          })
          .on_mouse_move((_event, cx) => {
            const source = spaces().find((space) => space.id === this.pressed);
            const over =
              source && (source.machine ?? null) === (requirement.space.machine ?? null) ? requirement.id : null;
            if (this.pressed !== null && this.over !== over) {
              this.over = over;
              cx.notify();
            }
          })
          .on_mouse_up("left", (_event, cx) => {
            const from = this.pressed;
            const over = this.over;
            this.pressed = null;
            this.over = null;
            if (from !== null && over === requirement.id && from !== requirement.id) {
              const target = spaces().findIndex((space) => space.id === requirement.id);
              if (target !== -1) run("space.move", { id: from, index: target + 1 });
            } else if (from === requirement.id) {
              this.selectRequirement(requirement, cx);
            }
            cx.notify();
          })
          .on_mouse_down("right", () => this.openSpaceMenu(requirement.space))
          .tooltip(
            `${requirement.terminalCount} terminals · drag to reorder · ${
              requirement.active ? (collapsed ? "click again to expand" : "click again to collapse") : "click to select"
            }`,
          )
          .child(Avatar(requirement.space, 18))
          .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(requirement.name))
          .when(requirement.terminalCount > 0, (el) => el.child(CountPill(requirement.terminalCount))),
      )
      .when(!collapsed, (el) =>
        el
          .child(
            h_flex()
              .id(`workspace-${requirement.id}`)
              .h(23)
              .pl(8)
              .pr(8)
              .gap(5)
              .items_center()
              .cursor_pointer()
              .hover((style) => style.bg(t.hover))
              .on_click(() => this.selectSpace(requirement.space))
              .tooltip(`${requirement.workspace.name}${requirement.workspace.branch ? ` · ${requirement.workspace.branch}` : ""}`)
              .child(Icon("folder", 12).text_color(t.muted))
              .child(
                div()
                  .flex_1()
                  .min_w(0)
                  .truncate()
                  .text_size(11.5)
                  .text_color(t.muted)
                  .child(requirement.workspace.name),
              )
              .when(prefs.showStatus, (el) => el.child(BranchStatus(t, requirement.workspace))),
          )
          .when(Boolean(workspaceBranch), (branch) => branch.child(workspaceBranch))
          .child(this.roots(requirement, t)),
      );
  }

  roots(requirement, t) {
    if (!requirement.roots.length)
      return div().pl(26).pb(4).text_size(11).text_color(t.dim).child("No live terminals");
    const rows = [];
    const tabCounts = new Map();
    for (const root of requirement.roots) tabCounts.set(root.node.tab, (tabCounts.get(root.node.tab) ?? 0) + 1);
    requirement.roots.forEach((root) => {
      const useTab = root.node.tabNamed && tabCounts.get(root.node.tab) === 1;
      rows.push(this.terminalRow(root.node, t, useTab, 12));
      root.repos.forEach((repo) => {
        rows.push(this.repoRow(repo, t, 24));
        this.agentTree(repo.agents, [], t, rows, 24);
      });
    });
    return v_flex().pb(4).children(rows);
  }

  agentTree(nodes, lead, t, rows, indent) {
    nodes.forEach((node, index) => {
      const last = index === nodes.length - 1;
      rows.push(this.terminalRow(node, t, false, indent, [...lead, last ? "└" : "├"]));
      this.agentTree(node.children, [...lead, last ? " " : "│"], t, rows, indent);
    });
  }

  terminalRow(node, t, useTab = false, indent = 0, lines = []) {
    const icon = ProgramIcon(node.program, 14);
    const active = node.address === this.focusedTerminal;
    const title = useTab && node.tabName ? node.tabName : displayName(node);
    return h_flex()
      .id(`terminal-${node.key}`)
      .h(26)
      .pl(6 + indent)
      .pr(6)
      .gap(6)
      .rounded(6)
      .items_center()
      .cursor_pointer()
      .when(active, (el) => el.bg(t.selected))
      .hover((style) => style.bg(t.hover))
      .on_click(() => this.focusAgent(node))
      .on_mouse_down("right", () => this.openAgentMenu(node))
      .tooltip(
        `${displayName(node)}${node.cwd ? ` · ${node.cwd}` : ""}${node.report ? ` · ${node.report}` : ""} · 右键停靠子 agent`,
      )
      .children(lines.map((line) => Rail(line)))
      .when(Boolean(icon), (el) => el.child(icon))
      .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(title))
      .when(Boolean(node.status), (el) => el.child(Status(t, node.status)));
  }

  repoRow(repo, t, indent) {
    const first = repo.agents[0];
    const prefs = this.prefs ?? normalizePreferences();
    const branch = this.branchLine(repo, t, 6 + indent, prefs);
    return v_flex()
      .child(
        h_flex()
          .id(`repo-${repo.key}`)
          .h(24)
          .pl(6 + indent)
          .pr(6)
          .gap(6)
          .rounded(6)
          .items_center()
          .cursor_pointer()
          .hover((style) => style.bg(t.hover))
          .on_click(() => first && this.focusAgent(first))
          .tooltip(
            `${repo.name}${repo.branch ? ` · ${repo.branch}` : ""}${repo.ahead ? ` · ⇡${repo.ahead}` : ""}${
              repo.behind ? ` · ⇣${repo.behind}` : ""
            }`,
          )
          .child(Icon("branch", 12).text_color(t.dim))
          .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(repo.name))
          .when(prefs.showStatus, (el) => el.child(BranchStatus(t, repo)))
          .when(repo.agents.length > 1, (el) => el.child(CountPill(repo.agents.length))),
      )
      .when(Boolean(branch), (el) => el.child(branch));
  }

  rail(t, model) {
    return v_flex()
      .id("requirements-rail")
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .items_center()
      .child(
        v_flex()
          .flex_1()
          .min_h(0)
          .pt(6)
          .gap(4)
          .items_center()
          .overflow_y_scrollbar()
          .mode("always")
          .children(
            model.requirements.map((requirement) =>
              h_flex()
                .id(`rail-${requirement.id}`)
                .w(32)
                .h(28)
                .flex_none()
                .justify_center()
                .items_center()
                .rounded(6)
                .when(requirement.active, (el) => el.bg(t.selected))
                .hover((style) => style.bg(t.hover))
                .on_click(() => this.selectSpace(requirement.space))
                .tooltip(`${requirement.name} · ${requirement.terminalCount} terminals`)
                .child(Avatar(requirement.space, 18)),
            ),
          ),
      )
      .child(this.railFooter(t));
  }
}
