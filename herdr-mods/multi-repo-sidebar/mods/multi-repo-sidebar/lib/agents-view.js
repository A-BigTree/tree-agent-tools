import { RANK, normalizeId } from "./model.js";

export const SECTION = { 4: "Needs you", 3: "Done", 2: "Working", 1: "Idle" };
export const SECTION_STATUS = { 4: "blocked", 3: "done", 2: "working" };
export const SORTS = [
  { id: "priority", label: "按优先级", icon: "clock" },
  { id: "grouped", label: "按需求分组", icon: "layers" },
];

export function normalizeSort(value) {
  return value === "priority" ? "priority" : "grouped";
}

export function clean(text) {
  return (text ?? "")
    .replace(
      /^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u,
      "",
    )
    .trim();
}

export function leadPanes(all) {
  const leads = new Map();
  for (const pane of all) {
    if (!pane.terminal) continue;
    const current = leads.get(pane.tab);
    if (!current || (!current.program?.agent && (pane.program?.agent || (!current.focused && pane.focused)))) {
      leads.set(pane.tab, pane);
    }
  }
  return leads;
}

export function titleFor(tab, lead) {
  const program = lead?.program?.name;
  const live = clean(lead?.title);
  const path = /^[~/]|^[A-Za-z]:\\/.test((lead?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling =
    live &&
    live !== (lead?.terminal ?? lead?.address) &&
    live !== program &&
    !path &&
    !live.includes("@") &&
    live.toLowerCase() !== lead?.program?.key;
  return (tab?.name === program || !tab?.named) && telling ? live : tab?.name;
}

export function kidStatus(terminal, listed) {
  if (listed.has(terminal.address)) return listed.get(terminal.address);
  if (terminal.status === "error") return "blocked";
  if (terminal.status === "done") return "idle";
  return terminal.status ?? null;
}

export function tree(all, address, lead = []) {
  const kids = all.filter(
    (kid) => String(kid.parent ?? "") === String(address) && kid.state === "live",
  );
  return kids.flatMap((kid) => {
    return [
      { t: kid, lines: [...lead, "└"] },
      ...tree(all, kid.address, [...lead, " "]),
    ];
  });
}

export function formatDuration(ms) {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

export function collectAgents({ agents = [], terminals = [], spaces = [], panes = [], focused = null } = {}) {
  const listed = new Map(agents.map((agent) => [agent.address, agent.status]));
  const nested = new Set(agents.flatMap((agent) => tree(terminals, agent.address).map((sub) => sub.t.address)));
  const rows = agents.filter((agent) => agent.pinned || !nested.has(agent.address));

  const tabCounts = new Map();
  for (const agent of rows) tabCounts.set(agent.tab, (tabCounts.get(agent.tab) ?? 0) + 1);

  const leads = leadPanes(panes);
  const tabs = new Map(spaces.flatMap((space) => (space.tabs ?? []).map((tab) => [tab.id, tab])));

  const labels = new Map();
  const details = new Map();
  for (const agent of rows) {
    const tab = tabs.get(agent.tab);
    const many = (tabCounts.get(agent.tab) ?? 0) > 1;
    const raw = tab ? titleFor(many ? { ...tab, named: false } : tab, many ? agent : leads.get(agent.tab)) : null;
    const label = raw || agent.tab_name || agent.title || agent.program?.name || "";
    labels.set(agent.address, label);
    details.set(agent.address, /^\d+$/.test(label) ? null : label);
  }

  const seen = new Map();
  for (const agent of rows) {
    const key = `${agent.space_name ?? ""}\u0000${details.get(agent.address) ?? ""}`;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  for (const agent of rows) {
    if (details.get(agent.address) == null && seen.get(`${agent.space_name ?? ""}\u0000`) > 1) {
      details.set(agent.address, labels.get(agent.address));
    }
  }

  const kidRank = (terminal) => {
    const status = kidStatus(terminal, listed);
    return RANK[status === "done" ? "idle" : status] ?? 0;
  };

  return {
    listed,
    focused: focused?.agent ?? null,
    rows: rows.map((agent) => ({
      address: agent.address,
      pane: agent.pane,
      space: normalizeId(agent.space),
      spaceName: agent.space_name || "",
      tab: agent.tab,
      status: agent.status,
      program: agent.program,
      title: agent.title,
      seq: Number(agent.seq ?? 0),
      pinned: Boolean(agent.pinned),
      focused: Boolean(agent.focused),
      label: labels.get(agent.address),
      detail: details.get(agent.address),
      machine: agent.address.includes("/") ? agent.address.split("/")[0] : null,
      subs: tree(terminals, agent.address),
      urgency: Math.max(
        RANK[agent.status] ?? 0,
        ...tree(terminals, agent.address).map((sub) => kidRank(sub.t)),
      ),
    })),
  };
}

export function groupRows(rows, sort, changed = {}) {
  const order = (a, b) =>
    b.urgency - a.urgency ||
    (changed?.[b.address]?.at ?? 0) - (changed?.[a.address]?.at ?? 0) ||
    b.seq - a.seq;

  const pinned = rows.filter((row) => row.pinned).sort(order);
  const rest = rows.filter((row) => !row.pinned).sort(order);
  const groups = [];
  if (pinned.length) groups.push({ id: "pinned", label: "Pinned", status: null, members: pinned });

  if (sort === "priority") {
    for (const row of rest) {
      const rank = row.urgency || RANK.idle;
      const id = `sec-${rank}`;
      if (groups.at(-1)?.id === id) groups.at(-1).members.push(row);
      else groups.push({ id, label: SECTION[rank], status: SECTION_STATUS[rank] ?? null, members: [row] });
    }
    return groups;
  }

  const bySpace = new Map();
  for (const row of rest) {
    const id = `sp-${row.space}`;
    let group = bySpace.get(id);
    if (!group) {
      group = { id, label: row.spaceName, status: null, members: [] };
      bySpace.set(id, group);
      groups.push(group);
    }
    group.members.push(row);
  }
  return groups;
}

export function trackChanges(rows, previous, now) {
  const changed = previous && typeof previous === "object" ? { ...previous } : {};
  let dirty = false;
  for (const row of rows) {
    const status = row.status === "done" ? "idle" : row.status;
    if (changed[row.address]?.s === status) continue;
    changed[row.address] = { s: status, at: now };
    dirty = true;
  }
  if (!dirty) return { changed, dirty };
  const listed = new Set(rows.map((row) => row.address));
  for (const [address, entry] of Object.entries(changed)) {
    if (!listed.has(address) && now - entry.at > 30 * 86400000) delete changed[address];
  }
  return { changed, dirty };
}
