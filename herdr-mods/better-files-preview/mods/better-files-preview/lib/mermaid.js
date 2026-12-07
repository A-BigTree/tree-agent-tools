const OPEN = /^ {0,3}(`{3,}|~{3,})\s*([^\s]*)/;
const CLOSE = /^ {0,3}(`{3,}|~{3,})\s*$/;

export function splitMermaid(source) {
  const out = [];
  let text = [];
  let fence = null;
  const flush = () => {
    if (text.join("\n").trim()) out.push({ kind: "text", text: text.join("\n") });
    text = [];
  };
  for (const line of String(source ?? "").split("\n")) {
    if (fence) {
      const close = CLOSE.exec(line);
      if (close && close[1][0] === fence.char && close[1].length >= fence.length) {
        out.push({ kind: "mermaid", code: fence.code.join("\n") });
        fence = null;
      } else {
        fence.code.push(line);
      }
      continue;
    }
    const open = OPEN.exec(line);
    if (open && open[2].toLowerCase() === "mermaid") {
      flush();
      fence = { char: open[1][0], length: open[1].length, code: [] };
      continue;
    }
    text.push(line);
  }
  if (fence) {
    text.unshift(`${fence.char.repeat(fence.length)}mermaid`, ...fence.code);
    fence = null;
  }
  flush();
  return out;
}

export function diagramId(code) {
  const source = String(code ?? "");
  let hash = 5381;
  for (let i = 0; i < source.length; i += 1) hash = ((hash << 5) + hash + source.charCodeAt(i)) >>> 0;
  return `${source.length.toString(36)}-${hash.toString(36)}`;
}
