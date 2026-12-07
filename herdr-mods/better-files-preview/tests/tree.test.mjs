import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTree, treeRows } from "../mods/better-files-preview/lib/tree.js";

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
  assert.deepEqual(paths(treeRows(root)), ["b", "b/y.txt", "a.txt", "z.txt"]);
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
  assert.deepEqual(paths(treeRows(root, inner)), ["a", "a/b", "a/x.txt", "top.txt"]);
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
