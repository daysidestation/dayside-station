// The shapes the Access view's trees are drawn from. Everything here is
// computed from the projection's answer. Presentation order is shared by the catalogs.

import { httpRequest } from './endpoints.js';
import { catalogGroups } from './catalogGroups.js';
import { pathOf } from './rolePatterns.js';

const ROLES = ['owner', 'admin', 'member'];

/** The semantic effects, in the order the access matrix reads them. An effect outside the list follows, by name. */
export const EFFECT_ORDER = ['read', 'write', 'execute', 'impersonate', 'inject', 'clock', 'provision'];
const byEffect = (a, b) => ((EFFECT_ORDER.indexOf(a) + 1 || 99) - (EFFECT_ORDER.indexOf(b) + 1 || 99)) || a.localeCompare(b);

// `effects` counts the permissions that carry each effect; only an effect that occurs has an entry.
const emptyStats = () => ({ permissions: 0, sensitive: 0, owner: 0, admin: 0, member: 0, operations: 0, effects: {} });
function count(stats, row) {
  stats.permissions += 1;
  for (const effect of new Set(row.effects ?? [])) stats.effects[effect] = (stats.effects[effect] ?? 0) + 1;
  if (row.sensitive) stats.sensitive += 1;
  // What each built-in role gives, from the server's role pages (`givenBy`). Unknown stays unknown: no figure.
  for (const role of ROLES) stats[role] = row.givenBy == null || stats[role] == null ? null : stats[role] + (row.givenBy.includes(role) ? 1 : 0);
  stats.operations += row.operations ?? 0;
}
function add(stats, other) {
  for (const [name, value] of Object.entries(other)) {
    if (name === 'effects') for (const [effect, held] of Object.entries(value)) stats.effects[effect] = (stats.effects[effect] ?? 0) + held;
    else stats[name] = value == null || stats[name] == null ? null : stats[name] + value;
  }
}
/** The effects that occur anywhere in a tree, in reading order: the columns its rows share. */
export const effectsIn = nodes => [...new Set(nodes.flatMap(node => Object.keys(node.stats.effects)))].sort(byEffect);

export const wordsOf = text => String(text ?? '').toLowerCase().split(/\s+/).filter(Boolean);

/**
 * Nested nodes from rows that each carry a list of parts. A row lands on the
 * node its parts spell; a node with one child and no row of its own is folded
 * into that child, so `a.b.c` with no siblings is one row. A branch is
 * `{ key, path, label, children, stats }`; a leaf is `{ key, leaf, stats }`.
 */
function nest(rows, partsOf, { joiner, root, tally, sort = false }) {
  const top = { parts: [], children: new Map(), rows: [] };
  for (const row of rows) {
    let node = top;
    const parts = partsOf(row);
    parts.forEach((part, index) => {
      if (!node.children.has(part)) node.children.set(part, { parts: parts.slice(0, index + 1), children: new Map(), rows: [] });
      node = node.children.get(part);
    });
    node.rows.push(row);
  }
  const finish = (node, above) => {
    let at = node;
    while (at.children.size === 1 && !at.rows.length) at = at.children.values().next().value;
    const path = at.parts.join(joiner);
    const leaves = at.rows.map(row => {
      const stats = emptyStats();
      tally(stats, row);
      return { key: `${root}=${row.id}`, leaf: row, stats };
    });
    const branches = [...at.children.values()].map(child => finish(child, at.parts.length));
    if (sort) branches.sort((a, b) => (a.label ?? pathOf(a.leaf).slice(path.length + 1)).localeCompare(b.label ?? pathOf(b.leaf).slice(path.length + 1)));
    if (!branches.length && leaves.length === 1) return leaves[0];
    const stats = emptyStats();
    const children = [...leaves, ...branches];
    for (const child of children) add(stats, child.stats);
    return { key: `${root}/${path}`, path, label: at.parts.slice(above).join(joiner), children, stats };
  };
  const loose = top.rows.map(row => {
    const stats = emptyStats();
    tally(stats, row);
    return { key: `${root}=${row.id}`, leaf: row, stats };
  });
  const first = [...top.children.values()].map(child => finish(child, 0));
  if (sort) first.sort((a, b) => (a.label ?? pathOf(a.leaf)).localeCompare(b.label ?? pathOf(b.leaf)));
  return [...loose, ...first];
}

/**
 * The permission tree: each group, then the dotted parts of each id. `words`
 * keeps the permissions that contain every word, with the nodes above them.
 */
export function buildPermissionTree({ groups = [], permissions = [] } = {}, words = []) {
  const labels = new Map(groups.map(group => [group.id, group.label]));
  const kept = !words.length ? permissions : permissions.filter(row => {
    // Only words the row itself shows: its id, its group, its effects and "sensitive".
    const text = [row.id, labels.get(row.group), ...(row.effects ?? []), row.sensitive ? 'sensitive' : ''].join(' ').toLowerCase();
    return words.every(word => text.includes(word));
  });
  return catalogGroups(groups).flatMap(group => {
    const rows = kept.filter(row => row.group === group.id);
    if (!rows.length) return [];
    // Nested by path, the service that declares a permission first: every row above a permission is a pattern a role can hold.
    const children = nest(rows, row => pathOf(row).split('.'), { joiner: '.', root: group.id, tally: count, sort: true });
    const stats = emptyStats();
    for (const row of rows) count(stats, row);
    return [{ key: group.id, label: group.label, group: true, kind: group.kind, path: '',
      names: children.map(child => child.label ?? child.leaf.id), children, stats }];
  });
}

const JOINER = { http: '/', spa: '/', cli: ' ', job: ':' };
/**
 * The parts an operation is filed under: its path without the parameters it
 * ends in, a command's words, or a job's name. A list and one of its items
 * land on the same row.
 */
function operationParts(row) {
  const { channel, operation } = row;
  const path = channel === 'spa' ? operation : httpRequest(row)?.path ?? null;
  if (path !== null) {
    const parts = path.split('/').filter(Boolean);
    while (parts.length && /^[:*]/.test(parts.at(-1))) parts.pop();
    return parts;
  }
  if (channel === 'cli') return operation.split(/\s+/).slice(1);
  if (channel === 'job') return operation.split(':');
  return [];
}
// A list of things to open, followed by the operations that go straight to a page.
// Stable within both groups, including siblings at each path depth.
export const branchesFirst = (nodes, isLeaf = node => node.leaf) => [
  ...nodes.filter(node => !isLeaf(node)), ...nodes.filter(isLeaf),
];
const leavesOf = node => (node.leaf ? [node] : node.children.flatMap(leavesOf));

/**
 * One service's operations by path prefix. A service with up to `flatUpTo`
 * operations is a flat list; a prefix holding fewer than `worthARow` has no row
 * of its own; one holding up to `flatUpTo` lists them without deeper rows.
 */
export function buildOperationTree(rows, root, { flatUpTo = 8, worthARow = 4 } = {}) {
  const tally = stats => { stats.permissions += 1; };
  const order = row => httpRequest(row)?.address ?? row.operation;
  const inOrder = (a, b) => order(a).localeCompare(order(b)) || a.operation.localeCompare(b.operation);
  const sorted = [...rows].sort(inOrder);
  const flat = node => leavesOf(node).sort((a, b) => inOrder(a.leaf, b.leaf));
  const channel = sorted[0]?.channel;
  const joiner = JOINER[channel] ?? '/';
  const lead = joiner === '/' ? '/' : '';
  const named = node => ({ ...node, label: lead + node.path });
  // A prefix with only a few operations is not worth a row: they are listed where it would have been.
  const settle = node => (node.leaf ? [node]
    : node.stats.permissions < worthARow ? flat(node)
      : node.stats.permissions <= flatUpTo ? [{ ...named(node), children: flat(node) }]
        : [{ ...named(node), children: branchesFirst(node.children.flatMap(settle)) }]);
  const nested = nest(sorted, operationParts, { joiner, root, tally });
  if (sorted.length <= flatUpTo) return nested.flatMap(leavesOf).sort((a, b) => inOrder(a.leaf, b.leaf));
  // What the whole service shares is said once, by the service's own row.
  const branches = nested.filter(node => !node.leaf);
  const start = branches.length === 1 && lead ? [...nested.filter(node => node.leaf), ...branches[0].children] : nested;
  return branchesFirst(start.flatMap(settle));
}

function find(nodes, key) {
  for (const node of nodes) {
    if (node.key === key) return node;
    const match = node.children && find(node.children, key);
    if (match) return match;
  }
  return null;
}

/** A group with one app can give that app's pattern. A mixed group is given one part at a time. */
export function permissionBranch(tree, key) {
  const node = find(tree, key);
  if (!node || node.leaf) return null;
  const single = node.children.length === 1 && !node.children[0].leaf;
  const path = node.group ? (single ? node.children[0].path : null) : node.path;
  return { node, path, leaves: leavesOf(node).map(entry => entry.leaf) };
}

/** Every key that opens: a group or a branch. */
export function openableKeys(nodes) {
  return nodes.flatMap(node => (node.leaf ? [] : [node.key, ...openableKeys(node.children ?? [])]));
}

/** How many rows a tree shows with these keys open. */
export function shownRows(nodes, open) {
  return nodes.reduce((sum, node) => sum + 1 + (!node.leaf && open.has(node.key) ? shownRows(node.children ?? [], open) : 0), 0);
}
