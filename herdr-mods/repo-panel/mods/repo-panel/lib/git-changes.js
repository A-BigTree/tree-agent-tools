export const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];
export const MAX_FILES = 2000;
export const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
export const DEFAULT_BASES = ["origin/HEAD", "origin/main", "origin/master", "main", "master", "develop"];

const RANK = { U: 5, D: 4, A: 3, "?": 3, R: 2, M: 1, T: 1 };

export function baseCandidates(upstream) {
  return [...(upstream ? [upstream] : []), ...DEFAULT_BASES];
}

export function parseNameStatus(text) {
  const fields = String(text ?? "").split("\0");
  const out = [];
  for (let i = 0; i + 1 < fields.length; ) {
    const status = fields[i][0];
    if (status === "R" || status === "C") {
      if (i + 2 >= fields.length || !fields[i + 2]) break;
      out.push({ status, path: fields[i + 2], oldPath: fields[i + 1] });
      i += 3;
    } else {
      out.push({ status, path: fields[i + 1], oldPath: null });
      i += 2;
    }
  }
  return out;
}

export function parsePaths(text) {
  return String(text ?? "").split("\0").filter(Boolean);
}

export function parseNumstat(text) {
  const fields = String(text ?? "").split("\0");
  const out = new Map();
  for (let i = 0; i < fields.length; ) {
    const match = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(fields[i]);
    if (!match) {
      i += 1;
      continue;
    }
    const stat = { add: Number(match[1]) || 0, del: Number(match[2]) || 0, binary: match[1] === "-" };
    if (match[3] === "") {
      if (i + 2 >= fields.length) break;
      if (fields[i + 2]) out.set(fields[i + 2], stat);
      i += 3;
    } else {
      out.set(match[3], stat);
      i += 1;
    }
  }
  return out;
}

export function parsePorcelain(text) {
  const out = new Map();
  for (const entry of String(text ?? "").split("\0")) {
    if (entry.length > 3) out.set(entry.slice(3), entry.slice(0, 2));
  }
  return out;
}

export function markOf(xy) {
  if (xy === "??") return "A";
  if (xy.includes("U") || xy === "AA" || xy === "DD") return "U";
  if (xy.includes("D")) return "D";
  if (xy.includes("A") || xy.includes("?")) return "A";
  return "M";
}

export function mergeStatus(a, b) {
  if (!a) return b;
  if (!b) return a;
  return (RANK[b] ?? 0) > (RANK[a] ?? 0) ? b : a;
}

export function collectChanges({ nameStatus, untracked = "", numstat = "", limit = MAX_FILES }) {
  const byPath = new Map();
  for (const entry of parseNameStatus(nameStatus)) byPath.set(entry.path, { ...entry });
  for (const path of parsePaths(untracked)) {
    const existing = byPath.get(path);
    if (existing) existing.status = mergeStatus(existing.status, "?");
    else byPath.set(path, { status: "?", path, oldPath: null });
  }
  const stats = parseNumstat(numstat);
  const files = [...byPath.values()]
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((file) => {
      const stat = stats.get(file.path);
      return {
        path: file.path,
        oldPath: file.oldPath,
        status: file.status,
        add: stat?.binary ? 0 : (stat?.add ?? 0),
        del: stat?.binary ? 0 : (stat?.del ?? 0),
        binary: Boolean(stat?.binary),
      };
    });
  return { files: files.slice(0, limit), limited: files.length > limit };
}
