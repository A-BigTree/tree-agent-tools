export function locate({ spaces, panes, focused }) {
  const space = spaces.find((candidate) => candidate.active);
  const pane = focused?.pane ? panes.find((candidate) => candidate.pane === focused.pane) : null;
  const remote = focused && focused.terminal?.includes("/") ? focused.terminal.split("/")[0] : null;
  const on = focused?.pane === null ? remote : (space?.machine ?? null);
  return { cwd: pane?.cwd || focused?.cwd || space?.folder || null, on };
}

export function locationKey(location) {
  return JSON.stringify(location);
}
