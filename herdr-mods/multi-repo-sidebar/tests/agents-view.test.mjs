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
