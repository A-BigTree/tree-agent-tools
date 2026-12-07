const EXTERNAL = /^(https?:|mailto:|ssh:|git:)/i;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

export function resolveLink(href, fromPath) {
  const raw = String(href ?? "").trim();
  if (!raw || raw.startsWith("#")) return { kind: "skip" };
  if (EXTERNAL.test(raw)) return { kind: "web" };
  if (SCHEME.test(raw) || raw.startsWith("//")) return { kind: "skip" };
  const target = raw.split("#")[0].split("?")[0];
  if (!target) return { kind: "skip" };
  const parts = target.startsWith("/") ? [] : String(fromPath ?? "").split("/").slice(0, -1);
  for (const segment of target.split("/")) {
    let decoded = segment;
    try {
      decoded = decodeURIComponent(segment);
    } catch {}
    if (decoded.includes("\0")) return { kind: "skip" };
    for (const part of decoded.split(/[/\\]/)) {
      if (!part || part === ".") continue;
      if (part === "..") {
        if (!parts.length) return { kind: "skip" };
        parts.pop();
        continue;
      }
      parts.push(part);
    }
  }
  return parts.length ? { kind: "file", path: parts.join("/") } : { kind: "skip" };
}
