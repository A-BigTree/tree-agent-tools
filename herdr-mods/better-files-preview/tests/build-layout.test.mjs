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

test("the panel blocks point at the Better Files Preview", () => {
  const body = buildLayout(layout()).children[1].children[0];
  assert.deepEqual(body.children[0].content, { mod: "better-files-preview", props: { tab: "files" } });
  assert.deepEqual(body.children[1].content, { mod: "better-files-preview", props: { tab: "changes" } });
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
