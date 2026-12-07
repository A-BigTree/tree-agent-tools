import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveLink } from "../mods/better-files-preview/lib/links.js";
import { locate, locationKey } from "../mods/better-files-preview/lib/location.js";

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

test("encoded traversal is refused", () => {
  assert.deepEqual(resolveLink("%2e%2e/%2e%2e/etc/passwd", "docs/x.md"), { kind: "skip" });
  assert.deepEqual(resolveLink("..%2f..%2fetc/passwd", "docs/x.md"), { kind: "skip" });
  assert.deepEqual(resolveLink("..%5c..%5cx", "docs/x.md"), { kind: "skip" });
  assert.deepEqual(resolveLink("/%2e%2e/%2e%2e/etc", "docs/x.md"), { kind: "skip" });
  assert.deepEqual(resolveLink("a%00b.md", "docs/x.md"), { kind: "skip" });
});

test("redundant separators and dot-like names are normalised", () => {
  assert.deepEqual(resolveLink("a//b/./c/", "docs/x.md"), { kind: "file", path: "docs/a/b/c" });
  assert.deepEqual(resolveLink("/", "docs/x.md"), { kind: "skip" });
  assert.deepEqual(resolveLink("....//x", "docs/x.md"), { kind: "file", path: "docs/..../x" });
});

test("unknown schemes and protocol-relative links are not files", () => {
  assert.deepEqual(resolveLink("javascript:alert(1)", "docs/x.md"), { kind: "skip" });
  assert.deepEqual(resolveLink("data:text/plain,x", "docs/x.md"), { kind: "skip" });
  assert.deepEqual(resolveLink("file:///etc/passwd", "docs/x.md"), { kind: "skip" });
  assert.deepEqual(resolveLink("ftp://h/p", "docs/x.md"), { kind: "skip" });
  assert.deepEqual(resolveLink("//host/p", "docs/x.md"), { kind: "skip" });
  assert.deepEqual(resolveLink("HTTPS://e.com", "docs/x.md"), { kind: "web" });
});

test("a missing linking file still resolves", () => {
  assert.deepEqual(resolveLink("a.md", undefined), { kind: "file", path: "a.md" });
});

test("the location follows the focused pane's folder", () => {
  const spaces = [{ id: "s1", active: true, folder: "/space", machine: null }];
  const panes = [{ pane: "p1", cwd: "/pane" }];
  assert.deepEqual(locate({ spaces, panes, focused: { pane: "p1" } }), { cwd: "/pane", on: null });
  assert.deepEqual(locate({ spaces, panes, focused: { pane: null, terminal: "t1", cwd: "/term" } }), { cwd: "/term", on: null });
  assert.deepEqual(locate({ spaces, panes, focused: { pane: null, terminal: "vps/t1", cwd: "/term" } }), { cwd: "/term", on: "vps" });
  assert.deepEqual(locate({ spaces, panes, focused: null }), { cwd: "/space", on: null });
  assert.deepEqual(locate({ spaces, panes, focused: { pane: undefined, terminal: "vps/t1", cwd: "/term" } }), { cwd: "/term", on: "vps" });
  assert.notEqual(locationKey({ cwd: "/a", on: null }), locationKey({ cwd: "/b", on: null }));
});
