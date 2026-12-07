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

test("a truncated rename record is dropped", () => {
  assert.deepEqual(parseNameStatus(`M${NUL}a${NUL}R100${NUL}old${NUL}`), [
    { status: "M", path: "a", oldPath: null },
  ]);
});

test("a complete rename at the end of the output is kept", () => {
  assert.deepEqual(parseNameStatus(`R100${NUL}old${NUL}new${NUL}`), [
    { status: "R", path: "new", oldPath: "old" },
  ]);
});

test("z-separated paths drop empty fields", () => {
  assert.deepEqual(parsePaths(`a.txt${NUL}dir/b.txt${NUL}`), ["a.txt", "dir/b.txt"]);
  assert.deepEqual(parsePaths(""), []);
});

test("numstat maps paths to line counts and handles renames and binaries", () => {
  const text = ["1\t2\tkeep.txt", "3\t0\t", "old.txt", "new.txt", "-\t-\tlogo.png", ""].join(NUL);
  const stats = parseNumstat(text);
  assert.deepEqual(stats.get("keep.txt"), { add: 1, del: 2, binary: false });
  assert.deepEqual(stats.get("new.txt"), { add: 3, del: 0, binary: false });
  assert.deepEqual(stats.get("logo.png"), { add: 0, del: 0, binary: true });
  assert.equal(stats.has("old.txt"), false);
});

test("a truncated rename numstat record is dropped", () => {
  assert.equal(parseNumstat(`3\t0\t${NUL}old${NUL}`).size, 0);
});

test("porcelain maps every path to its xy code", () => {
  const text = [" M keep.txt", "?? a/new.txt", "A  staged.txt", "UU both.txt", ""].join(NUL);
  const marks = parsePorcelain(text);
  assert.equal(marks.get("keep.txt"), " M");
  assert.equal(marks.get("a/new.txt"), "??");
  assert.equal(marks.get("both.txt"), "UU");
  assert.equal(marks.size, 4);
});

test("porcelain keeps paths with spaces and dots", () => {
  const marks = parsePorcelain(` M my file.txt${NUL}?? .config/x${NUL}`);
  assert.equal(marks.get("my file.txt"), " M");
  assert.equal(marks.get(".config/x"), "??");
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

test("an explicit limit caps the file list", () => {
  const names = [`M${NUL}a.txt${NUL}`, `M${NUL}b.txt${NUL}`].join("");
  const { files, limited } = collectChanges({ nameStatus: names, limit: 1 });
  assert.equal(files.length, 1);
  assert.equal(limited, true);
});

test("the file list is capped", () => {
  const names = Array.from({ length: MAX_FILES + 1 }, (_, i) => `M${NUL}f${i}.txt${NUL}`).join("");
  const { files, limited } = collectChanges({ nameStatus: names });
  assert.equal(files.length, MAX_FILES);
  assert.equal(limited, true);
});

test("the empty tree is a full sha-1", () => {
  assert.equal(EMPTY_TREE.length, 40);
});
