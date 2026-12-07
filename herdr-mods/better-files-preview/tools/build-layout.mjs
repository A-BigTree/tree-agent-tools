import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const TABS = { files: "files", changes: "changes" };

export function buildLayout(source) {
  const layout = structuredClone(source);
  const find = (node, id) => {
    if (node?.id === id) return node;
    for (const child of node?.children ?? []) {
      const hit = find(child, id);
      if (hit) return hit;
    }
    return null;
  };
  const body = find(layout, "panel-body");
  if (!body?.children?.length) throw new Error("layout has no panel-body stack");
  let replaced = 0;
  for (const child of body.children) {
    if (!TABS[child.id]) continue;
    child.content = { mod: "better-files-preview", props: { tab: TABS[child.id] } };
    replaced += 1;
  }
  if (!replaced) throw new Error("panel-body has no files or changes block");
  return layout;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) {
    console.error("usage: node tools/build-layout.mjs <source layout.json> <output layout.json>");
    process.exit(2);
  }
  const layout = buildLayout(JSON.parse(await readFile(input, "utf8")));
  await writeFile(output, `${JSON.stringify(layout, null, 2)}\n`);
}
