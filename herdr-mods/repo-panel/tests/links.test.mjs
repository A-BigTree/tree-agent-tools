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
