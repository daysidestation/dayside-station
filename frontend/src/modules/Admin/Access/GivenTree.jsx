import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Checkbox, TextInput } from '@mantine/core';
import { IconSearch } from '@tabler/icons-react';
import { LoadingState } from '@/lib/ui';
import { ACCESS_API, linkTo } from './accessLinks.js';
import { AccessProblem } from './EntityPage.jsx';
import { TreeControls, TreeRows, useOpenRows } from './AccessTree.jsx';
import { buildPermissionTree, openableKeys, wordsOf } from './treeShapes.js';
import { useAccessRead } from './useAccessModel.js';
import { pathOf } from './rolePatterns.js';

const plural = (count, one, many = one + 's') => `${count.toLocaleString()} ${count === 1 ? one : many}`;
const leavesUnder = node => (node.leaf ? [node.leaf.id] : node.children.flatMap(leavesUnder));
// A tree this short is read open; a longer one opens by its groups.
const OPEN_UP_TO = 14;

/** `all`, `some` or `none` of a node's permissions are ticked. A node with nothing to tick is `none`. */
export function tickState(ids, ticked) {
  const held = ids.filter(id => ticked.has(id)).length;
  return held === 0 ? 'none' : held === ids.length ? 'all' : 'some';
}

/**
 * Permissions as the one tree of the view, with why each is there.
 *
 * Read (`pick` absent): the permissions in `ids`, each with `through(id)`:
 * `{ word, node }`, the short word a closed row above it repeats and the full
 * reason on the permission's own row.
 *
 * Pick: the same tree as the picker of a role. Every row above a permission is
 * a pattern (`school.*`, `school.reports.*`), so a tick there holds the row and
 * whatever is declared under it later; a tick on a permission names that one.
 *
 *   pick.shown         ids the tree lists: what may be named, what a pattern reaches, what is held
 *   pick.held          Map id → { named, by }: what the role holds, and the pattern that covers it
 *   pick.nameable      Set of ids that may be named one by one
 *   pick.reach         Set of ids a pattern may hand over
 *   pick.locked(id)    why a permission is held without a tick here (a parent role), or null
 *   pick.blanket(path) the label of the role's own pattern on that row, or null
 *   pick.onPaths(paths, on)   a tick on a row: its path, or an app's few paths
 *   pick.onId(id, on)         a tick on one permission
 */
export default function GivenTree({ name, ids, through = () => null, pick = null, none = 'none', label = 'permissions' }) {
  const { data, error, reload } = useAccessRead(`${ACCESS_API}/permission-tree`, 'permissions');
  const [query, setQuery] = useState('');
  const words = useMemo(() => wordsOf(query), [query]);
  const shown = useMemo(() => new Set(pick ? pick.shown : ids), [ids, pick?.shown]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo(() => (data?.permissions ?? []).filter(row => shown.has(row.id)), [data, shown]);
  const tree = useMemo(() => (data ? buildPermissionTree({ groups: data.groups, permissions: rows }, words) : []), [data, rows, words]);
  const keys = useMemo(() => openableKeys(tree), [tree]);
  const short = rows.length <= OPEN_UP_TO;
  const openRows = useOpenRows(short ? null : name, { filtering: short || words.length > 0, filterKey: query });
  if (error) return <AccessProblem error={error} what="The permissions" onRetry={reload} />;
  if (!data) return <LoadingState label="permissions" rows={4} />;
  // A permission the contracts no longer declare still shows, by its id, so nothing held is hidden.
  const undeclared = ids.filter(id => !data.permissions.some(row => row.id === id));
  if (!rows.length && !undeclared.length) return <p className="access__none">{none}</p>;
  const ticked = pick ? new Set([...pick.held.keys(), ...rows.filter(row => pick.locked(row.id)).map(row => row.id)]) : null;
  const apps = new Set(rows.map(row => row.group)).size;
  const total = tree.reduce((sum, group) => sum + group.stats.permissions, 0);
  // Why each permission is there is said once: on the highest row whose permissions all come the same way.
  // Under that row nothing repeats it; a row whose permissions come several ways leaves it to the rows below.
  const says = new Map();
  const quiet = new Set();
  const settle = (node, covered) => {
    if (node.leaf) { if (covered) quiet.add(node.leaf.id); return; }
    const ways = [...new Set(leavesUnder(node).map(id => through(id)?.word ?? ''))];
    const one = !covered && ways.length === 1 && ways[0] ? ways[0] : null;
    if (one) says.set(node.key, `through ${one}`);
    node.children.forEach(child => settle(child, covered || Boolean(one)));
  };
  if (!pick) tree.forEach(node => settle(node, false));
  const wordsOfNode = node => says.get(node.key) ?? null;
  const leafRows = node => (node.leaf ? [node.leaf] : node.children.flatMap(leafRows));
  // An app is the few services under it: its tick holds each of them whole.
  const pathsOf = node => (node.group ? [...new Set(leafRows(node).filter(row => !pick || pick.reach.has(row.id)).map(row => pathOf(row).split('.')[0]))] : [node.path]);
  const tick = node => {
    if (!pick) return null;
    const under = leavesUnder(node);
    const paths = pathsOf(node);
    const own = paths.length > 0 && paths.every(path => pick.blanket(path));
    // Held from above: a wider pattern of the role's, or a parent role, covers the whole row.
    const above = !own && under.every(id => pick.locked(id) || (pick.held.get(id)?.by && !pick.held.get(id).named));
    const can = under.some(id => pick.reach.has(id) && !pick.locked(id));
    // The box says what is held under the row today: a pattern narrowed to reads is "some", not "all".
    const counted = tickState(under.filter(id => pick.reach.has(id) || ticked.has(id)), ticked);
    const state = own && counted === 'none' ? 'all' : counted;
    return <Checkbox size="xs" className="access-tree__tick" aria-label={`Everything in ${node.label}`} data-state={state}
      checked={state === 'all'} indeterminate={state === 'some'} disabled={pick.disabled || !can || above}
      onChange={() => pick.onPaths(paths, state !== 'all')} />;
  };
  const treeRows = { ...openRows, lead: tick,
    branchCells: node => {
      const under = leavesUnder(node);
      const paths = pick ? pathsOf(node) : [];
      const own = paths.length > 0 && paths.every(path => pick.blanket(path)) ? paths.map(path => pick.blanket(path)).join(', ') : null;
      return <>
        <span className="access-tree__figure" data-label={pick ? 'held' : label}>
          {pick ? `${under.filter(id => ticked.has(id)).length.toLocaleString()} of ${under.length.toLocaleString()}` : under.length.toLocaleString()}</span>
        <span className="access-tree__through">{pick ? (own ? <><span className="access__id">{own}</span>, and what is added here later</> : null) : wordsOfNode(node)}</span>
      </>;
    },
    leafRow: (node, under) => {
      const row = node.leaf;
      const prefix = under && row.id.startsWith(under + '.') ? under + '.' : '';
      const locked = pick?.locked(row.id) ?? null;
      const held = pick?.held.get(row.id) ?? null;
      const covered = held?.by && !held.named ? <>through <span className="access__id">{held.by}</span></> : null;
      const cannot = pick && !pick.nameable.has(row.id) && !held && !locked;
      return <>
        {/* A permission that is held only through a row above it has no box of its own: the editor says so once. */}
        {pick && (cannot ? <span className="access-tree__tick access-tree__tick--none" data-state="none" aria-hidden="true" />
          : <Checkbox size="xs" className="access-tree__tick" aria-label={row.id} data-state={ticked.has(row.id) ? 'all' : 'none'}
            checked={ticked.has(row.id)} disabled={pick.disabled || Boolean(locked) || Boolean(covered)}
            onChange={() => pick.onId(row.id, !held?.named)} />)}
        <Link className="access-tree__leaf-name access__id" to={linkTo({ kind: 'permission', id: row.id })}>
          {prefix && <span className="access-tree__prefix">{prefix}</span>}{row.id.slice(prefix.length)}</Link>
        <span className="access-tree__effect">{(row.effects ?? []).join(', ')}{row.sensitive ? ', sensitive' : ''}</span>
        <span className="access-tree__through">{pick ? locked ?? covered ?? (cannot ? (pick.reach.has(row.id) ? null : 'never through a role')
          : held?.named ? 'named' : null) : quiet.has(row.id) ? through(row.id)?.also ?? null : through(row.id)?.node ?? null}</span>
      </>;
    } };
  return <div className={`access-tree access-tree--given${pick ? ' access-tree--pick' : ''}`}>
    <TreeControls onOpenAll={() => openRows.openAll(keys)} onCloseAll={() => openRows.closeAll(keys)}
      summary={pick ? `${plural(ticked.size, 'permission')} held, of ${total.toLocaleString()} listed`
        : words.length ? `${total.toLocaleString()} of ${rows.length.toLocaleString()} ${label} match`
          : `${plural(rows.length, 'permission')} in ${plural(apps, 'app')}`} />
    {rows.length > OPEN_UP_TO && <TextInput className="access-tree__filter" size="xs" type="search" aria-label={`Filter ${label}`} placeholder={`Filter ${label}`}
      leftSection={<IconSearch size={14} stroke={1.75} />} value={query} onChange={event => setQuery(event.currentTarget.value)} />}
    {total ? <TreeRows nodes={pick ? tree.map(group => ({ ...group, names: pathsOf(group).map(path => `${path}.*`) })) : tree} rows={treeRows} /> : <p className="access__none">Nothing matches “{query}”.</p>}
    {undeclared.length > 0 && <p className="access__row-note">Not declared by any contract now: <span className="access__run">{undeclared.map(id => <span key={id} className="access__id">{id}</span>)}</span></p>}
  </div>;
}
