import { test } from "node:test";
import assert from "node:assert/strict";
import { diagramId, splitMermaid } from "../mods/better-files-preview/lib/mermaid.js";

const text = (value) => ({ kind: "text", text: value });
const diagram = (code) => ({ kind: "mermaid", code });

test("a mermaid fence becomes its own segment", () => {
  const source = ["# Title", "", "Intro", "", "```mermaid", "graph TD", "  A --> B", "```", "", "After"].join("\n");
  assert.deepEqual(splitMermaid(source), [
    text("# Title\n\nIntro\n"),
    diagram("graph TD\n  A --> B"),
    text("\nAfter"),
  ]);
});

test("markdown without diagrams is one text segment", () => {
  const source = "# Title\n\n```js\nconst a = 1;\n```\n";
  assert.deepEqual(splitMermaid(source), [text(source)]);
});

test("only mermaid info strings open a diagram", () => {
  const source = "```mermaid\ngraph LR\n```\n```mermaidjs\nnot a diagram\n```\n``` Mermaid\nx\n```";
  assert.deepEqual(splitMermaid(source), [
    diagram("graph LR"),
    text("```mermaidjs\nnot a diagram\n```"),
    diagram("x"),
  ]);
});

test("adjacent diagrams produce no empty text segments", () => {
  const source = "```mermaid\ngraph TD\n```\n```mermaid\nsequenceDiagram\n  A->>B: hi\n```";
  assert.deepEqual(splitMermaid(source), [diagram("graph TD"), diagram("sequenceDiagram\n  A->>B: hi")]);
});

test("an unterminated fence stays text", () => {
  const source = "```mermaid\ngraph TD\n  A --> B";
  assert.deepEqual(splitMermaid(source), [text(source)]);
});

test("tilde and longer fences work, and blank text between diagrams is dropped", () => {
  const source = "~~~mermaid\npie\n```\n~~~\n\n````mermaid\ngraph TD\n````\n";
  assert.deepEqual(splitMermaid(source), [diagram("pie\n```"), diagram("graph TD")]);
});

test("a closing fence of another kind does not end the block", () => {
  const source = "```mermaid\nclassDiagram\n~~~\nClassA <|-- ClassB\n```\n";
  assert.deepEqual(splitMermaid(source), [diagram("classDiagram\n~~~\nClassA <|-- ClassB")]);
});

test("empty input gives no segments", () => {
  assert.deepEqual(splitMermaid(""), []);
  assert.deepEqual(splitMermaid(null), []);
});

test("diagram ids are stable and depend on the code", () => {
  assert.equal(diagramId("graph TD"), diagramId("graph TD"));
  assert.notEqual(diagramId("graph TD"), diagramId("graph LR"));
  assert.match(diagramId("graph TD"), /^[a-z0-9]+-[a-z0-9]+$/);
});
