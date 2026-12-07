const EXTERNAL = /^(https?:|mailto:|ssh:|git:)/i;

export function resolveLink(href, fromPath) {
  const raw = String(href ?? "").trim();
  if (!raw || raw.startsWith("#")) return { kind: "skip" };
  if (EXTERNAL.test(raw)) return { kind: "web" };
  const target = raw.split("#")[0].split("?")[0];
  if (!target) return { kind: "skip" };
  const parts = target.startsWith("/") ? [] : fromPath.split("/").slice(0, -1);
  for (const part of target.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!parts.length) return { kind: "skip" };
      parts.pop();
      continue;
    }
    try {
      parts.push(decodeURIComponent(part));
    } catch {
      parts.push(part);
    }
  }
  return parts.length ? { kind: "file", path: parts.join("/") } : { kind: "skip" };
}
