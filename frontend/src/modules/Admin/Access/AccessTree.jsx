import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { treeKeyDown } from './treeKeys.js';
import { Link, useLocation } from 'react-router-dom';
import { useAdminNavigationType } from '../shared/heldRoute.js';
import { UnstyledButton } from '@mantine/core';
import { IconChevronRight } from '@tabler/icons-react';
import { catalogGroups, DomainIcon } from './catalogGroups.js';
import { LoadingState } from '@/lib/ui';
import { linkTo } from './accessLinks.js';
import { endpoints } from './endpoints.js';
import { ACCESS_WORD, AccessProblem, EntityLink, OperationLink, OperationLinks } from './EntityPage.jsx';
import { branchesFirst, buildOperationTree, buildPermissionTree, effectsIn, openableKeys, wordsOf } from './treeShapes.js';
import { reasonText, useAccessRead } from './useAccessModel.js';
import { treePath, useTreeOutline } from './treeReads.js';
import { API_PAGE, COMMON, HEADING, LOG_NAME, TREE, WORD, capital } from './words.js';

const stored = name => {
  try { return JSON.parse(window.sessionStorage.getItem(name) ?? 'null'); } catch { return null; }
};
const store = (name, value) => {
  try { window.sessionStorage.setItem(name, JSON.stringify(value)); } catch { /* A private window keeps nothing; the tree still works. */ }
};

/**
 * Which rows are open, kept for the visit so that Back returns to the same
 * tree. While a filter is on, every match is open and what is closed by hand
 * is remembered only until the filter changes.
 */
// On a phone the tree starts as its groups: ten lines that fit one screen.
const NONE_OPEN = [];
// A tree this short is read open: closed, it would leave most of the screen empty.
const FITS_OPEN = 28;

export function useOpenRows(name, { filtering = false, filterKey = '', initial = null } = {}) {
  // A tree with no name keeps what is open only while it is on the page.
  const storeName = name ? `access.tree.open.${name}` : null;
  // Until somebody opens or closes a row, the tree stands as `initial` says: open far enough to read.
  const [kept, setOpen] = useState(() => { const was = storeName && stored(storeName); return Array.isArray(was) ? new Set(was) : null; });
  const first = useMemo(() => new Set(initial ?? []), [initial]);
  const open = kept ?? first;
  const [shut, setShut] = useState(() => new Set());
  useEffect(() => { setShut(new Set()); }, [filterKey]);
  const change = useCallback(next => { setOpen(next); if (storeName) store(storeName, [...next]); }, [storeName]);
  const isOpen = useCallback(key => (filtering ? !shut.has(key) : open.has(key)), [filtering, shut, open]);
  const toggle = useCallback(key => {
    const flip = from => { const next = new Set(from); if (next.has(key)) next.delete(key); else next.add(key); return next; };
    if (filtering) setShut(flip); else change(flip(open));
  }, [filtering, open, change]);
  // Opening adds to what is open: a tree that opens only its groups leaves the services under them as they were.
  const openAll = useCallback(keys => { if (filtering) setShut(new Set()); else change(new Set([...open, ...keys])); }, [filtering, open, change]);
  const closeAll = useCallback(keys => { if (filtering) setShut(new Set(keys)); else change(new Set()); }, [filtering, change]);
  return { isOpen, toggle, openAll, closeAll };
}

/** Puts the page back where it was scrolled to when it is returned to with Back. */
export function useScrollBack(ref, ready) {
  const location = useLocation();
  const back = useAdminNavigationType() === 'POP';
  const name = `access.tree.scroll.${location.pathname}${location.search}`;
  const wanted = useRef(null);
  if (!wanted.current) wanted.current = { name, top: back ? stored(name) : null };
  useLayoutEffect(() => {
    const cancel = () => { wanted.current.top = null; };
    if (wanted.current.name !== name) cancel();
    const note = event => {
      const target = event.target === document ? document.scrollingElement : event.target;
      if (!target?.contains?.(ref.current)) return;
      cancel();
      store(name, target.scrollTop);
    };
    window.addEventListener('scroll', note, { capture: true, passive: true });
    const movement = ['wheel', 'touchmove', 'keydown'];
    movement.forEach(type => window.addEventListener(type, cancel, { capture: true, passive: true }));
    return () => {
      window.removeEventListener('scroll', note, true);
      movement.forEach(type => window.removeEventListener(type, cancel, true));
    };
  }, [name, ref]);
  // An open service may still be a single loading line. Check again when
  // its rows arrive, and let the browser clamp only once the list is final.
  const restore = useCallback(() => {
    const { top } = wanted.current;
    const tree = ref.current;
    if (!tree || wanted.current.name !== name || typeof top !== 'number' || top <= 0) return;
    let at = tree.parentElement;
    while (at && !(at.scrollHeight > at.clientHeight && /auto|scroll/.test(getComputedStyle(at).overflowY))) at = at.parentElement;
    at ??= document.scrollingElement;
    if (!at) return;
    if (at.scrollHeight - at.clientHeight < top && tree.querySelector('.access-tree__inside[role="status"]')) return;
    wanted.current.top = null;
    at.scrollTo?.({ top });
  }, [name, ref]);
  useLayoutEffect(() => { if (ready) restore(); }, [ready, restore]);
  return restore;
}

/** A number in a column. Zero is there to be skipped past. */
export const TreeFigure = ({ value, label }) => (
  <span className={`access-tree__figure${value ? '' : ' access-tree__figure--zero'}`} data-label={label}>{value == null ? '…' : value.toLocaleString()}</span>
);

// A deep link may open far below the fold. Move just the adjacent list,
// only when the selection appears outside it. Keep the page and focus still.
function revealSelection(row) {
  const pane = row?.closest('.access-pane--tree:not(.access-pane--page)');
  if (!pane || !pane.clientHeight || pane.contains(document.activeElement)) return;
  const bounds = pane.getBoundingClientRect();
  const target = (row.querySelector('a[aria-current="page"]') ?? row).getBoundingClientRect();
  if (target.top < bounds.top || target.bottom > bounds.bottom) {
    pane.scrollTop += target.top - bounds.top - (pane.clientHeight - target.height) / 2;
  }
}

/**
 * Nested rows: the one tree of the Admin access pages. A branch is a button that
 * opens it; what a row shows beside its name is the caller's: `branchCells(node)`
 * and `leafRow(node, under)`. `inside(node)` gives a branch's rows when they are
 * not in the node itself; `lead(node)` goes before a branch's name (a checkbox,
 * where the tree is a picker) and `nameOf(node, open)` names its button.
 */
export function TreeRows({ nodes, depth = 0, under = '', rows }) {
  const { isOpen, toggle, held = null, branchCells, leafRow, inside = null, lead = null, nameOf = null, onPick = null, current = null, isCurrentLeaf = null } = rows;
  return <ul className="access-tree__rows" onKeyDown={depth === 0 ? treeKeyDown : undefined}>{nodes.map(node => {
    const indent = { '--depth': depth };
    if (node.leaf) {
      const selected = isCurrentLeaf?.(node);
      return <li key={node.key} ref={selected ? revealSelection : null}
        className={selected ? 'access-tree__row access-tree__row--leaf access-tree__row--current' : 'access-tree__row access-tree__row--leaf'}
        style={indent}>{leafRow(node, under)}</li>;
    }
    const open = isOpen(node.key);
    // Touch users can explore a branch without leaving the list. Prefixes
    // without their own page need only the one full-width button.
    const split = onPick && (rows.hasPage?.(node) ?? true);
    const arrow = <IconChevronRight className="access-tree__chevron" size={14} stroke={2} aria-hidden="true" />;
    // Where a row has a page of its own, opening it shows that page; the row closes only when it is the page already shown.
    // A row with no page of its own opens and closes; one whose page is already shown closes; one just chosen stays open.
    const press = () => { if (!split || onPick(node) !== false || !open) toggle(node.key); };
    return <li key={node.key}>
      <div className={`access-tree__row${split ? ' access-tree__row--split' : ''}${node.group ? ' access-tree__row--group' : ''}${current === node.key ? ' access-tree__row--current' : ''}`} style={indent}>
        {lead?.(node)}
        {split && <UnstyledButton className="access-tree__toggle" aria-expanded={open}
          aria-label={TREE.toggle(node.label, open)} disabled={Boolean(held?.(node.key))}
          onClick={() => toggle(node.key)}>{arrow}</UnstyledButton>}
        <UnstyledButton className="access-tree__name" aria-expanded={open} aria-label={nameOf?.(node, open)} aria-current={current === node.key ? 'true' : undefined} onClick={press}
          onKeyDown={event => {
            if (event.key === 'Enter') { event.preventDefault(); press(); }
            // The arrows open and close a branch where it stands. They never go to its page: that is Enter's.
            // A row the page keeps open (it leads to what is shown) cannot close: Left then goes to the branch above it.
            if ((event.key === 'ArrowRight' && !open) || (event.key === 'ArrowLeft' && open && !held?.(node.key))) { event.preventDefault(); event.stopPropagation(); toggle(node.key); }
          }}>
          {!split && arrow}
          <span className={node.group ? 'access-tree__group-name' : 'access-tree__branch-name'}>{node.group && <DomainIcon id={node.key} />}{node.label}</span>
          {node.group && !open && node.names?.length > 0 && <span className="access-tree__names">{node.names.join(', ')}</span>}
        </UnstyledButton>
        {branchCells(node)}
      </div>
      {open && (inside?.(node, depth + 1) ?? <TreeRows nodes={node.children} depth={depth + 1} under={node.path ?? under} rows={rows} />)}
    </li>;
  })}</ul>;
}

/** The two controls every tree has. They are text, not slabs. */
export function TreeControls({ summary, onOpenAll, onCloseAll, openLabel = TREE.expandAll }) {
  return <div className="access-tree__controls">
    <span className="access-tree__summary" role="status">{summary}</span>
    <UnstyledButton className="access-tree__control" onClick={onOpenAll}>{openLabel}</UnstyledButton>
    <UnstyledButton className="access-tree__control" onClick={onCloseAll}>{TREE.collapseAll}</UnstyledButton>
  </div>;
}

/** An id that may break after any dot. */
const dotted = id => id.split('.').flatMap((part, index, all) => {
  const more = index < all.length - 1;
  const piece = <span key={`p${index}`} className="access-tree__part">{part}{more ? '.' : ''}</span>;
  return more ? [piece, <wbr key={`b${index}`} />] : [piece];
});
const ROLE_ORDER = ['owner', 'admin', 'member'];

export function holdersText(holders) {
  const { people, screens, services } = holders;
  const parts = [people == null ? null : people === 0 ? TREE.noPeople : API_PAGE.people(people)];
  if (screens) parts.push(API_PAGE.screens(screens));
  if (services) parts.push(API_PAGE.services(services));
  return parts.filter(Boolean).join(', ');
}

/** An effect's count under a node. An effect that does not occur there has no figure at all. */
const EffectFigures = ({ effects, held }) => effects.map(effect => (held[effect]
  ? <TreeFigure key={effect} value={held[effect]} label={effect} /> : <span key={effect} className="access-tree__blank" />));

function PermissionCells({ node, effects }) {
  const { stats } = node;
  return <>
    <TreeFigure value={stats.permissions} label={TREE.figure.permissions(stats.permissions)} />
    <EffectFigures effects={effects} held={stats.effects} />
    <TreeFigure value={stats.sensitive} label={TREE.sensitiveWord} />
    <TreeFigure value={stats.owner} label="owner" />
    <TreeFigure value={stats.admin} label="admin" />
    <TreeFigure value={stats.member} label="member" />
    <TreeFigure value={stats.operations} label={TREE.figure.opens(stats.operations)} />
    <span className="access-tree__held" />
  </>;
}

function PermissionLeaf({ node, under, reasons, effects }) {
  const row = node.leaf;
  const prefix = under && row.id.startsWith(under + '.') ? under + '.' : '';
  const roles = row.givenBy;
  const unknown = [row.holders.people == null ? reasons.people : null, row.holders.screens == null ? reasons.screens : null].filter(Boolean);
  // "nobody" only when every count is known and none holds it.
  const quiet = row.holders.people === 0 && row.holders.screens === 0 && !row.holders.services;
  return <>
    <Link className="access-tree__leaf-name access__id" to={linkTo({ kind: 'permission', id: row.id })}>
      {prefix && <span className="access-tree__prefix">{dotted(prefix)}</span>}{dotted(row.id.slice(prefix.length))}
    </Link>
    <span className="access-tree__blank" />
    {effects.map(effect => (row.effects?.includes(effect) ? <span key={effect} className="access-tree__effect">{effect}</span>
      : <span key={effect} className="access-tree__blank" />))}
    <span className="access-tree__sensitive">{row.sensitive && TREE.sensitiveWord}</span>
    <span className="access-tree__roles">{roles == null ? '…' : roles.length ? roles.map(role => TREE.place[role]).join(', ') : <span className="access-tree__quiet">{TREE.noRole}</span>}</span>
    <span className="access-tree__figure" data-label={TREE.figure.opens(row.operations)}>{row.operations.toLocaleString()}</span>
    <span className="access-tree__held">
      {unknown.length > 0 && <span className="access__unknown-figure" title={unknown.map(reasonText).join('; ')}>?</span>}
      {unknown.length > 0 && ' '}{quiet ? <span className="access-tree__quiet">{COMMON.nobody}</span> : holdersText(row.holders)}
    </span>
  </>;
}

/** The keys of the rows above the first node that `is` what is looked for, or null when it is not in the tree. */
function trailTo(nodes, is, above = []) {
  for (const node of nodes) {
    if (is(node)) return above;
    const below = node.children ? trailTo(node.children, is, [...above, node.key]) : null;
    if (below) return below;
  }
  return null;
}

/** A leaf of a tree that stands beside a page: its name, the part the row above already says muted. */
function PaneLeaf({ to, id, under = '', current = false, label, children = null }) {
  const prefix = under && id.startsWith(under + '.') ? under + '.' : '';
  return <Link className="access-tree__leaf-name access__id" to={to} aria-label={label} aria-current={current ? 'page' : undefined}>
    {children ?? <>{prefix && <span className="access-tree__prefix">{dotted(prefix)}</span>}{dotted(id.slice(prefix.length))}</>}
  </Link>;
}

/**
 * Every permission as one tree: the app domains and the shared places, then
 * the dotted parts of each id down to the permission. Closed, each row says
 * what is under it; nothing is paged.
 */
export default function PermissionTree({ query = '', pane = null }) {
  const { data, given, error, reload } = useTreeOutline('permission');
  const words = useMemo(() => wordsOf(query), [query]);
  const tree = useMemo(() => (given ? buildPermissionTree(given, words) : []), [given, words]);
  const keys = useMemo(() => openableKeys(tree), [tree]);
  // Open to the first level under each group: enough to read what there is without opening anything.
  const groups = useMemo(() => tree.map(group => group.key), [tree]);
  const openRows = useOpenRows('permission', { filtering: words.length > 0, filterKey: query, initial: pane?.closed && tree.reduce((sum, group) => sum + 1 + group.children.length, 0) > FITS_OPEN ? NONE_OPEN : groups });
  const frame = useRef(null);
  useScrollBack(frame, Boolean(given && tree.length && !error));
  if (error) return pane?.errorOnPage ? null : <AccessProblem error={error} what={capital(COMMON.thing.permissions)} onRetry={reload} />;
  if (!given) return <LoadingState label={LOG_NAME.permissions} rows={6} />;
  const total = data.permissions.length;
  const shown = tree.reduce((sum, group) => sum + group.stats.permissions, 0);
  if (!shown) return <p className="access__none">{query ? [TREE.nothingMatches(query), TREE.tryFor.permission].join(' ') : COMMON.none}</p>;
  const reasons = data.reasons ?? {};
  // The columns are the effects that occur in what is shown, so every row's figures line up.
  const effects = effectsIn(tree);
  const summary = words.length ? TREE.matchIn(shown, total, tree.length) : TREE.allIn(total, tree.length);
  // Beside a page the tree is names and one count: the page says the rest.
  if (pane) {
    // The rows above the permission whose page is open stay open, so it is always in sight.
    const trail = new Set(pane.leaf ? trailTo(tree, node => node.leaf?.id === pane.leaf) ?? [] : []);
    const paneRows = { ...openRows, isOpen: key => trail.has(key) || openRows.isOpen(key), held: key => trail.has(key), current: pane.at, onPick: pane.onPick, isCurrentLeaf: node => node.leaf.id === pane.leaf,
      branchCells: node => <TreeFigure value={node.stats.permissions} label={TREE.figure.permissions(node.stats.permissions)} />,
      leafRow: (node, under) => <PaneLeaf to={linkTo({ kind: 'permission', id: node.leaf.id })} id={node.leaf.id} under={under} current={node.leaf.id === pane.leaf} /> };
    return <div className="access-tree access-tree--pane" ref={frame}>
      <TreeControls onOpenAll={() => openRows.openAll(keys)} onCloseAll={() => openRows.closeAll(keys)} summary={summary} />
      <TreeRows nodes={tree} rows={paneRows} />
    </div>;
  }
  const rows = { ...openRows, branchCells: node => <PermissionCells node={node} effects={effects} />,
    leafRow: (node, under) => <PermissionLeaf node={node} under={under} reasons={reasons} effects={effects} /> };
  // A long effect name (impersonate, provision) needs a wider column than read or write.
  const effectWidth = Math.max(58, ...effects.map(effect => effect.length * 7 + 14));
  return <div className="access-tree access-tree--permissions" ref={frame} style={{ '--effects': effects.length, '--effect-width': `${effectWidth}px` }}>
    <TreeControls onOpenAll={() => openRows.openAll(keys)} onCloseAll={() => openRows.closeAll(keys)} summary={summary} />
    {Object.entries(reasons).map(([what, reason]) => <p key={what} className="access-tree__why">
      {TREE.unknownWhy(what, reasonText(reason))}</p>)}
    <div className="access-tree__head" aria-hidden="true">
      <span />
      <span>{TREE.column.permissions}</span>
      <span className="access-tree__head-span access-tree__head-span--effects"><b>{TREE.column.effects}</b>
        {effects.map(effect => <i key={effect}>{capital(effect)}</i>)}</span>
      <span>{TREE.column.sensitive}</span>
      <span className="access-tree__head-span access-tree__head-span--roles"><b>{TREE.rolesThatGive}</b>{ROLE_ORDER.map(role => <i key={role}>{TREE.place[role]}</i>)}</span>
      <span>{HEADING.opens}</span>
      <span className="access-tree__head-held">{TREE.column.whoCanUse}</span>
    </div>
    <TreeRows nodes={tree} rows={rows} />
  </div>;
}

const NOUN = TREE.noun;
// With a filter on, a service opens by itself only while the matches are few enough to read.
const OPENS_ITSELF_UP_TO = 150;

function OperationLeaf({ node }) {
  const row = node.leaf;
  const flag = ACCESS_WORD[row.access];
  return <>
    <span className="access-tree__leaf-name">
      <OperationLink row={row} />
      {flag && <em className={`access__flag access__flag--${row.access}`}>{flag}</em>}
      {row.unchecked && <em className="access__flag access__flag--unchecked">{WORD.notCovered.toLowerCase()}</em>}
    </span>
    <span className="access-tree__blank" />
    <span className="access-tree__needs">{row.action ? <EntityLink kind="permission" id={row.action} />
      : <span className="access-tree__quiet">{TREE.noPermission}</span>}</span>
  </>;
}

// Group only the pane's labels, after finding the selected id and the branches
// above it. The contract tree, its counts and each operation remain independent.
function paneNodes(nodes) {
  return endpoints(nodes, node => node.leaf).map(batch => {
    const [first] = batch;
    if (!first.leaf) return { ...first, children: paneNodes(first.children) };
    return batch.length === 1 ? first : { ...first, requests: batch.map(node => node.leaf) };
  });
}

/** One service's operations, read when the service is opened and filed by path prefix. */
function ServiceRows({ node, depth, channel, query, rows, leaf = null }) {
  const path = treePath({ channel, query, group: node.groupId, service: node.service, rows: 1 });
  const { data, error, reload } = useAccessRead(path, 'operations');
  const { restore } = rows;
  useLayoutEffect(() => { if (data || error) restore(); }, [data, error, restore]);
  const nested = useMemo(() => (data ? buildOperationTree(data.items, node.key) : []), [data, node.key]);
  // The path rows above the API whose page is open stay open.
  const visible = useMemo(() => rows.pane ? paneNodes(nested) : nested, [nested, rows.pane]);
  const trail = useMemo(() => new Set(leaf ? trailTo(nested, entry => entry.leaf?.id === leaf) ?? [] : []), [nested, leaf]);
  const shown = useMemo(() => (trail.size ? { ...rows, isOpen: key => trail.has(key) || rows.isOpen(key), held: key => trail.has(key) } : rows), [rows, trail]);
  const indent = { '--depth': depth };
  if (error) return <div className="access-tree__inside" style={indent}><AccessProblem error={error} what={TREE.thisService} onRetry={reload} /></div>;
  if (!data) return <p className="access-tree__inside access__none" style={indent} role="status">{TREE.reading(node.label)}</p>;
  return <>
    <TreeRows nodes={visible} depth={depth} rows={shown} />
    {data.total > data.items.length && <p className="access-tree__inside access__none" style={indent}>
      {TREE.firstListed(data.items.length, data.total)}</p>}
  </>;
}

/**
 * APIs or views as one tree: the same groups as the permissions, then each
 * service, then its operations by path prefix. The outline is counts only; a
 * service's operations are read when it is opened.
 */
export function OperationTree({ channel = 'http', query = '', pane = null }) {
  const read = useTreeOutline('operation', channel, query);
  const { error, reload } = read;
  // While a narrower outline is read, the last one of this channel stays, so the tree does not blink between letters.
  const last = useRef(null);
  if (error) last.current = null;
  else if (read.data) last.current = { channel, data: read.data };
  const data = read.data ?? (last.current?.channel === channel ? last.current.data : null);
  const filtering = wordsOf(query).length > 0;
  const groupsOpen = useMemo(() => (data?.groups ?? []).map(group => group.id), [data]);
  const openRows = useOpenRows(`operation.${channel}`, { filtering, filterKey: `${channel} ${query}`, initial: pane?.closed && (data?.groups ?? []).reduce((sum, group) => sum + 1 + (group.services?.length ?? 0), 0) > FITS_OPEN ? NONE_OPEN : groupsOpen });
  // The services opened by hand while a filter matches too much. They belong to that filter: another starts with none.
  const pickedFor = `${channel} ${query}`;
  const [pick, setPick] = useState({ for: pickedFor, keys: new Set() });
  const picked = pick.for === pickedFor ? pick.keys : new Set();
  const setPicked = change => setPick(before => {
    const keys = before.for === pickedFor ? before.keys : new Set();
    return { for: pickedFor, keys: typeof change === 'function' ? change(keys) : change };
  });
  const frame = useRef(null);
  const restore = useScrollBack(frame, Boolean(data?.total && !error));
  const tree = useMemo(() => catalogGroups(data?.groups).map(group => ({
    key: group.id, label: group.label, group: true, names: group.services.map(service => service.id), stats: { permissions: group.operations },
    // A service with one operation is that operation: there is nothing to open.
    children: branchesFirst(group.services.map(service => (service.item ? { key: `${group.id}=${service.item.id}`, leaf: service.item, stats: { permissions: 1 } }
      : { key: `${group.id}/${service.id}`, label: service.id, service: service.id, groupId: group.id, children: [], stats: { permissions: service.operations } }))),
  })), [data]);
  if (error) return pane?.errorOnPage ? null : <AccessProblem error={error} what={TREE.theList(channel)} onRetry={reload} />;
  if (!data) return <LoadingState label={NOUN[channel][1]} rows={6} />;
  if (!data.total) return <p className="access__none">{query ? [TREE.nothingMatches(query), TREE.tryFor.operation].join(' ') : COMMON.none}</p>;
  const [one, many] = NOUN[channel];
  // Too many matches to read at once: the groups open, and a service waits to be asked for.
  const waits = filtering && data.total > OPENS_ITSELF_UP_TO;
  const isService = key => tree.some(group => group.children.some(service => service.key === key));
  // Beside an API's page, the group and the service it is filed under stay open.
  const trail = new Set(pane?.service ? tree.flatMap(group => group.children.filter(service => service.service === pane.service || service.leaf?.id === pane.leaf)
    .flatMap(service => [group.key, service.key])) : []);
  const rows = {
    restore,
    isOpen: key => trail.has(key) || (waits && isService(key) ? picked.has(key) : openRows.isOpen(key)), held: key => trail.has(key),
    toggle: key => (waits && isService(key) ? setPicked(before => { const next = new Set(before); if (next.has(key)) next.delete(key); else next.add(key); return next; }) : openRows.toggle(key)),
    branchCells: node => <><TreeFigure value={node.stats.permissions} label={node.stats.permissions === 1 ? one : many} /><span className="access-tree__needs" /></>,
    pane: Boolean(pane),
    leafRow: (node, under) => (pane
      ? <OperationLinks items={node.requests ?? [node.leaf]} under={under} selected={pane.leaf} className="access-tree__leaf-name access__id" />
      : <OperationLeaf node={node} />),
    ...(pane ? { current: pane.at, isCurrentLeaf: node => node.requests ? node.requests.some(row => row.id === pane.leaf) : node.leaf.id === pane.leaf,
      // A group and a service have a page; a path prefix inside a service only opens.
      hasPage: node => Boolean(node.group || node.service), onPick: pane.onPick,
      branchCells: node => <TreeFigure value={node.stats.permissions} label={node.stats.permissions === 1 ? one : many} /> } : {}),
  };
  rows.inside = (node, depth) => (node.service ? <ServiceRows node={node} depth={depth} channel={channel} query={query} rows={rows} leaf={pane?.leaf ?? null} /> : null);
  const groupKeys = tree.map(group => group.key);
  return <div className={`access-tree access-tree--operations${pane ? ' access-tree--pane' : ''}`} ref={frame}>
    <TreeControls openLabel={TREE.expandGroups} onOpenAll={() => openRows.openAll(groupKeys)}
      onCloseAll={() => { setPicked(new Set()); openRows.closeAll([...groupKeys, ...tree.flatMap(group => group.children.map(service => service.key))]); }}
      summary={TREE.countIn(data.total, NOUN[channel], filtering, tree.length)} />
    {!pane && <div className="access-tree__head" aria-hidden="true">
      <span />
      <span>{channel === 'spa' ? TREE.column.views : TREE.column.apis}</span>
      <span className="access-tree__head-held">{TREE.column.needs}</span>
    </div>}
    <TreeRows nodes={tree} rows={rows} />
  </div>;
}
