export function buildTree(files) {
  const dir = (name, path) => ({ name, path, dir: true, children: [], count: 0, add: 0, del: 0 });
  const root = dir("", "");
  const dirs = new Map([["", root]]);
  const dirAt = (path) => {
    const found = dirs.get(path);
    if (found) return found;
    const slash = path.lastIndexOf("/");
    const parent = dirAt(slash < 0 ? "" : path.slice(0, slash));
    const node = dir(path.slice(slash + 1), path);
    parent.children.push(node);
    dirs.set(path, node);
    return node;
  };
  for (const file of files) {
    const slash = file.path.lastIndexOf("/");
    const parent = dirAt(slash < 0 ? "" : file.path.slice(0, slash));
    parent.children.push({ ...file, name: file.path.slice(slash + 1), dir: false });
  }
  const sort = (node) => {
    node.children.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
    for (const child of node.children) if (child.dir) sort(child);
  };
  const total = (node) => {
    for (const child of node.children) {
      if (child.dir) total(child);
      node.count += child.dir ? child.count : 1;
      node.add += child.add ?? 0;
      node.del += child.del ?? 0;
    }
  };
  sort(root);
  total(root);
  return root;
}

export function treeRows(root, collapsed = new Set()) {
  const rows = [];
  const walk = (node, depth) => {
    for (const child of node.children) {
      rows.push({ node: child, depth });
      if (child.dir && !collapsed.has(child.path)) walk(child, depth + 1);
    }
  };
  walk(root, 0);
  return rows;
}
