import { ListShape } from '../../../lib/ui/LoadingLayouts.jsx';
import React, { createContext, useContext, useId, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Checkbox, TextInput } from '@mantine/core';
import { IconSearch } from '@tabler/icons-react';
import { LoadingState } from '@/lib/ui';
import { ACCESS_API, linkTo } from './accessLinks.js';
import { AccessProblem, softId } from './EntityPage.jsx';
import { TreeControls, TreeRows, useOpenRows } from './AccessTree.jsx';
import { buildPermissionTree, openableKeys, wordsOf } from './treeShapes.js';
import { useAccessRead } from './useAccessModel.js';
import { pathOf, patternLabel } from './rolePatterns.js';
import { ACTIONS, COMMON, LOG_NAME, ROLE_EDIT, ROLE_PAGE, TREE, WHO, capital, counted } from './words.js';

const leafRows = node => (node.leaf ? [node.leaf] : (node.full ?? node).children.flatMap(leafRows));
const leavesUnder = node => leafRows(node).map(row => row.id);

// A search hides leaves, but a branch still represents its entire pattern.
// Keep its original path even when just one child matches.
function matchingBranches(nodes, matches) {
  return nodes.flatMap(node => {
    if (node.leaf) return matches.has(node.leaf.id) ? [node] : [];
    const children = matchingBranches(node.children, matches);
    return children.length ? [{ ...node, children, full: node }] : [];
  });
}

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
 *   pick.blanket(path) the label and scope of the role's own pattern on that row, or null
 *   pick.onPaths(paths, on)   a tick on a row: its path, or an app's few paths
 *   pick.onId(id, on)         a tick on one permission
 *
 * `plain` counts the permissions alone, for the page of a household group: there "groups" are people.
 */
export const RoleOutline = createContext(null);

// Policy paths start with the role being described. Never guess a missing
// hop from the roster or combine separate paths through the same source.
export function addPath(paths, id, path, unknownOrigin = false) {
  const known = paths.get(id) ?? [];
  if (!known.some(other => other.unknownOrigin === unknownOrigin && other.path.length === path.length
    && other.path.every((part, i) => part === path[i]))) {
    paths.set(id, [...known, { path, unknownOrigin }]);
  }
}

function policyPath(role, entry) {
  const path = entry?.path;
  if (!Array.isArray(path) || !path.length || path[0] !== role.id ||
    path.some(id => typeof id !== 'string' || !id.trim()) || new Set(path).size !== path.length) return null;
  return path;
}

export function inheritedPath(role, entry) {
  const path = policyPath(role, entry);
  return path?.length > 1 ? path.slice(1) : null;
}

// A direct allow in the role detail can hide the definition's original source.
// Only the checked policy distinguishes names, patterns, defaults and parents.
export function roleSources(summary, actions, builtIn) {
  const named = new Set();
  const patterns = new Map();
  const paths = new Map();
  if (actions) {
    const direct = new Set(summary.direct);
    const stored = summary.definition?.direct;
    if (Array.isArray(stored)) {
      for (const id of stored) if (direct.has(id) && actions.has(id)) named.add(id);
    }
    if (Array.isArray(summary.covered)) {
      for (const entry of summary.covered) {
        if (policyPath(summary, entry)?.length !== 1 || typeof entry.pattern !== 'string' || !entry.pattern.trim()
          || !direct.has(entry.action) || !actions.has(entry.action)) continue;
        const labels = patterns.get(entry.action) ?? new Set();
        labels.add(entry.pattern);
        patterns.set(entry.action, labels);
      }
    }
    for (const entry of summary.inherited) {
      const path = inheritedPath(summary, entry);
      if (path) addPath(paths, entry.action, path);
    }
  }
  const own = id => {
    if (named.has(id)) return { word: ACTIONS.direct, node: ACTIONS.direct };
    const by = [...(patterns.get(id) ?? [])].join(', ');
    if (by) return { word: by, node: <>{COMMON.through} <span className="access__id">{by}</span></> };
    if (builtIn && actions?.has(id) && summary.direct.includes(id)) return { word: ROLE_PAGE.defaults, node: ROLE_PAGE.aDefault };
    return null;
  };
  return { named, paths, own };
}

// A future pattern can have no current actions. The policy supplies its
// complete route, including each distinct way of reaching the same source.
export function inheritedPatterns(policy, ids, draft = false) {
  const patterns = new Map();
  const paths = new Map();
  for (const id of ids) {
    const role = policy?.roles?.find(row => row.id === id);
    if (!Array.isArray(role?.future)) continue;
    for (const entry of role.future) {
      const path = policyPath(role, entry);
      if (!path || typeof entry.pattern !== 'string' || !entry.pattern.endsWith('*')) continue;
      const route = draft ? path : path.slice(1);
      if (!route.length) continue;
      const label = patternLabel(entry);
      const from = route.at(-1);
      const key = JSON.stringify([from, label]);
      patterns.set(key, { ...entry, from, label, inherited: true });
      addPath(paths, key, route);
    }
  }
  return [...patterns].map(([key, entry]) => ({ ...entry, paths: paths.get(key) }));
}

export function Sources({ own, paths }) {
  const outline = useContext(RoleOutline);
  return <span className="access-map__paths">
    {own && <span>{own}.{' '}</span>}
    {paths.map(({ path, unknownOrigin }, position) => <span key={JSON.stringify([path, unknownOrigin])}>
      {unknownOrigin ? ACTIONS.route : ACTIONS.from}{' '}
      {path.slice().reverse().map((id, index) => <React.Fragment key={id}>
        {index > 0 && <> {ACTIONS.via} </>}
        <Link to={linkTo({ kind: 'role', id })}>{outline.nameOf('role', id) || id}</Link>
      </React.Fragment>)}{unknownOrigin && <> {ACTIONS.originUnknown}</>}.{position < paths.length - 1 && ' '}
    </span>)}
  </span>;
}

export function patternFuture(entry) {
  const narrowed = Boolean(entry.effects || entry.ordinary || entry.without);
  if (entry.pattern === '*') return narrowed ? ACTIONS.matchingLater : ROLE_PAGE.everything;
  return narrowed ? ACTIONS.matchingLater : ROLE_EDIT.later;
}

export default function GivenTree({ name, ids, through = () => null, pick = null, none = COMMON.none, label = ACTIONS.actions, plain = false }) {
  // Only what a permission is called and where it stands is shown of it, which no save changes.
  const outline = useContext(RoleOutline);
  const read = useAccessRead(outline ? null : `${ACCESS_API}/permission-tree`, LOG_NAME.permissions, { follows: false });
  const { data, error, reload } = outline ?? read;
  const [query, setQuery] = useState('');
  const filterNote = useId();
  const words = useMemo(() => wordsOf(query), [query]);
  const filteringPicker = Boolean(pick && words.length);
  const shown = useMemo(() => new Set(pick ? pick.shown : ids), [ids, pick?.shown]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo(() => (data?.permissions ?? []).filter(row => shown.has(row.id)), [data, shown]);
  const full = useMemo(() => (data ? buildPermissionTree({ groups: data.groups, permissions: rows }) : []), [data, rows]);
  const matches = useMemo(() => (data && words.length
    ? buildPermissionTree({ groups: data.groups, permissions: rows }, words) : full), [data, rows, words, full]);
  const tree = useMemo(() => (filteringPicker
    ? matchingBranches(full, new Set(matches.flatMap(leavesUnder))) : matches), [filteringPicker, full, matches]);
  const keys = useMemo(() => openableKeys(tree), [tree]);
  const short = rows.length <= OPEN_UP_TO;
  const openRows = useOpenRows(short ? null : name, { filtering: short || words.length > 0, filterKey: query });
  if (error) return <AccessProblem error={error} what={capital(COMMON.thing.permissions)} onRetry={reload} />;
  if (!data) return <LoadingState componentId="GivenTree" regionId="list" placeholder={GivenTreeListShape} label={COMMON.thing.permissions} />;
  // A permission the contracts no longer declare still shows, by its id, so nothing held is hidden.
  const undeclared = ids.filter(id => !data.permissions.some(row => row.id === id));
  if (!rows.length && !undeclared.length) return <p className="access__none">{none}</p>;
  const ticked = pick ? new Set([...pick.held.keys(), ...rows.filter(row => pick.locked(row.id)).map(row => row.id)]) : null;
  const groups = new Set(rows.map(row => row.group)).size;
  const total = matches.reduce((sum, group) => sum + group.stats.permissions, 0);
  // Why each permission is there is said once: on the highest row whose permissions all come the same way.
  // Under that row nothing repeats it; a row whose permissions come several ways leaves it to the rows below.
  const says = new Map();
  const quiet = new Set();
  const settle = (node, covered) => {
    if (node.leaf) { if (covered) quiet.add(node.leaf.id); return; }
    const ways = [...new Set(leavesUnder(node).map(id => through(id)?.word ?? ''))];
    const one = !covered && ways.length === 1 && ways[0] ? ways[0] : null;
    if (one) says.set(node.key, outline && one === ACTIONS.direct ? one : WHO.through(one));
    node.children.forEach(child => settle(child, covered || Boolean(one)));
  };
  if (!pick) tree.forEach(node => settle(node, false));
  const wordsOfNode = node => says.get(node.key) ?? null;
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
    // The box counts today's grants. The separate pattern label explains future grants.
    const state = tickState(under.filter(id => pick.reach.has(id) || ticked.has(id)), ticked);
    return <Checkbox size="xs" className="access-tree__tick" aria-label={ROLE_EDIT.everythingIn(node.label)} data-state={state}
      ref={input => { if (input) input.indeterminate = state === 'some'; }}
      aria-checked={state === 'some' ? 'mixed' : state === 'all'}
      aria-describedby={filteringPicker ? filterNote : undefined}
      checked={state === 'all'} indeterminate={state === 'some'} disabled={pick.disabled || filteringPicker || !can || above}
      onChange={() => pick.onPaths(paths, state !== 'all')} />;
  };
  const treeRows = { ...openRows, lead: tick, rolePreview: Boolean(outline),
    branchCells: node => {
      const under = leavesUnder(node);
      const paths = pick ? pathsOf(node) : [];
      const patterns = paths.map(path => pick.blanket(path));
      const own = patterns.length > 0 && patterns.every(Boolean) ? patterns.map(entry => entry.label).join(', ') : null;
      const later = patterns.some(entry => entry?.narrowed) ? ACTIONS.matchingLater : ROLE_EDIT.later;
      const held = pick && under.filter(id => ticked.has(id)).length;
      const actionPicker = pick && outline;
      const figureLabel = outline ? (under.length === 1 ? ACTIONS.action.toLowerCase() : ACTIONS.actions)
        : TREE.figure.permissions(under.length);
      return <>
        <span className="access-tree__figure" data-label={actionPicker ? undefined : pick ? ROLE_EDIT.held : figureLabel}>
          {actionPicker ? (pick.actions == null ? ACTIONS.statuses.unknown : ACTIONS.pickerCount(held, under.length))
            : pick ? TREE.some(held, under.length) : under.length.toLocaleString()}</span>
        <span className="access-tree__through">{pick ? (own ? <><span className="access__id">{own}</span>, {later}</> : null) : wordsOfNode(node)}</span>
      </>;
    },
    leafRow: (node, under) => {
      const row = node.leaf;
      const prefix = under && row.id.startsWith(under + '.') ? under + '.' : '';
      const locked = pick?.locked(row.id) ?? null;
      const held = pick?.held.get(row.id) ?? null;
      const covered = held?.by && !held.named ? <>{COMMON.through} <span className="access__id">{held.by}</span></> : null;
      const paths = pick?.paths?.get(row.id);
      const own = held?.named ? (outline ? ACTIONS.direct : ROLE_EDIT.named) : covered;
      const source = paths ? <Sources own={own} paths={paths} /> : locked ?? own;
      const cannot = pick && !pick.nameable.has(row.id) && !held && !locked;
      return <>
        {/* A permission that is held only through a row above it has no box of its own: the editor says so once. */}
        {pick && (cannot ? <span className="access-tree__tick access-tree__tick--none" data-state="none" aria-hidden="true" />
          : <Checkbox size="xs" className="access-tree__tick" aria-label={row.id} data-state={ticked.has(row.id) ? 'all' : 'none'}
            checked={ticked.has(row.id)} disabled={pick.disabled || Boolean(locked) || Boolean(covered)}
            onChange={() => pick.onId(row.id, !held?.named)} />)}
        <Link className="access-tree__leaf-name access__id" to={outline?.permissionLink?.(row.id) ?? linkTo({ kind: 'permission', id: row.id })} aria-label={row.id}>
          {prefix && <><span className="access-tree__prefix">{softId(under)}.</span><wbr /></>}{softId(row.id.slice(prefix.length))}</Link>
        <span className="access-tree__effect">{(row.effects ?? []).join(', ')}{row.sensitive ? `, ${TREE.sensitiveWord}` : ''}</span>
        <span className="access-tree__through">{pick ? source ?? (cannot && !pick.reach.has(row.id) ? ROLE_EDIT.neverThroughRole : null)
          : quiet.has(row.id) ? through(row.id)?.also ?? null : through(row.id)?.node ?? null}</span>
      </>;
    } };
  // The picker keeps full branches for grants. Its preview follows the visible services.
  const groupsShown = pick ? tree.map(group => {
    const visible = outline && filteringPicker ? matches.find(match => match.key === group.key) : group;
    return { ...group, names: pathsOf(visible).map(path => `${path}.*`) };
  }) : tree;
  return <div className={`access-tree access-tree--given${pick ? ' access-tree--pick' : ''}`}>
    <TreeControls onOpenAll={() => openRows.openAll(keys)} onCloseAll={() => openRows.closeAll(keys)}
      summary={outline ? (words.length ? ACTIONS.listed(total) : null) : pick ? ROLE_EDIT.heldOf(ticked.size, total)
        : words.length ? WHO.match(total, rows.length, label)
          : plain ? counted(rows.length, ACTIONS.action.toLowerCase()) : WHO.inGroups(rows.length, groups)} />
    {rows.length > OPEN_UP_TO && <TextInput className="access-tree__filter" size="xs" type="search" aria-label={TREE.filter(outline ? ACTIONS.actions : label)} placeholder={TREE.filter(outline ? ACTIONS.actions : label)}
      leftSection={<IconSearch size={14} stroke={1.75} />} value={query} onChange={event => setQuery(event.currentTarget.value)} />}
    {filteringPicker && total > 0 && <p className="access__row-note" id={filterNote} role="status">{ROLE_EDIT.clearBranchFilter}</p>}
    {total ? <TreeRows nodes={groupsShown} rows={treeRows} /> : <p className="access__none">{TREE.nothingMatches(query)}</p>}
    {undeclared.length > 0 && <p className="access__row-note">{WHO.undeclared} <span className="access__run">{undeclared.map(id => <span key={id} className="access__id">{id}</span>)}</span></p>}
  </div>;
}

function GivenTreeListShape() {
  return <ListShape count={5} icon="check" trailing />;
}
