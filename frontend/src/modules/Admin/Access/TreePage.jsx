import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Button, NativeSelect, SegmentedControl, TextInput } from '@mantine/core';
import { IconSearch } from '@tabler/icons-react';
import { catalogGroups, DomainIcon } from './catalogGroups.js';
import { LoadingState } from '@/lib/ui';
import { ACCESS_API, API_TYPES, LIST_PATH, NEW_ROLE_PATH, linkTo, listTo } from './accessLinks.js';
import PermissionTree, { OperationTree, holdersText } from './AccessTree.jsx';
import { endpoints } from './endpoints.js';
import { AccessProblem, EntityLink, OperationLink, OperationLinks, Section, softId } from './EntityPage.jsx';
import { branchesFirst, buildPermissionTree } from './treeShapes.js';
import { draftOf, heldBy, parsePattern, pathOf, reachable } from './rolePatterns.js';
import { useAccessRead } from './useAccessModel.js';
import { treePath, useTreeOutline } from './treeReads.js';
import { useAccessShell, useSettled } from './accessShell.js';
import { CHANNEL_MANY, COMMON, KIND, LOG_NAME, PLACE, TREE, WARN, capital, counted } from './words.js';

const lower = word => word.replace(/^(?!APIs)./, letter => letter.toLowerCase());
const leavesOf = node => (node.leaf ? [node.leaf] : node.children.flatMap(leavesOf));
const find = (nodes, key) => { for (const node of nodes) { if (node.key === key) return node; const below = node.children ? find(node.children, key) : null; if (below) return below; } return null; };
const typeOf = params => API_TYPES.find(entry => entry.type === params.get('type')) ?? API_TYPES[0];
export const channelOf = (kind, params) => (kind === 'view' ? 'spa' : typeOf(params).channel);
/** The address of a branch's page: the list of its kind, at that place in the tree. */
export const branchTo = (kind, key, type = null) => LIST_PATH[kind] + '?' + new URLSearchParams({ ...(type && type !== 'http' ? { type } : {}), at: key });

/** What a tree of APIs or views can be narrowed to (`?show=`), and which rows each keeps. */
export const SHOWS = ['open', 'refused', 'uncovered'];
export const showOf = params => (SHOWS.includes(params.get('show')) ? params.get('show') : null);
export const isShown = (row, show) => (show === 'open' ? row.access === 'public' : show === 'refused' ? row.access === 'refused' : show === 'uncovered' ? Boolean(row.unchecked) : true);
/** The list of a kind narrowed to one state, in the whole tree or at one place in it. */
export function shownTo(kind, show, { type = null, at = null } = {}) {
  const tail = new URLSearchParams({ ...(type && type !== 'http' ? { type } : {}), ...(at ? { at } : {}), ...(show ? { show } : {}) }).toString();
  return LIST_PATH[kind] + (tail ? '?' + tail : '');
}

const withFilter = (to, text) => text ? to + (to.includes('?') ? '&' : '?') + new URLSearchParams({ q: text }) : to;

// The right-hand links lead to the same places as the tree, with its filter.
function useTreeLinks(kind) {
  const [params] = useSearchParams();
  const type = kind === 'operation' ? typeOf(params).type : null;
  const query = params.get('q');
  return {
    branch: key => withFilter(branchTo(kind, key, type), query),
    shown: (show, at) => withFilter(shownTo(kind, show, { type, at }), query),
  };
}

/** The same outline stands beside the selected page, or alone on a phone. */
export function TreePane({ kind, leaf = null, page = false, channel: selected = null, service = null }) {
  const [params, setParams] = useSearchParams();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const onList = pathname.replace(/\/+$/, '') === LIST_PATH[kind];
  const asked = onList ? params.get('q') ?? '' : null;
  const [text, setText] = useState(asked ?? '');
  // Detail URLs have no query of their own. Keep the current filter beside
  // them and take it from the address on Back, including on a narrow screen.
  useEffect(() => { if (asked !== null) setText(asked); }, [asked]);
  const sought = useSettled(text.trim());
  useEffect(() => {
    if (asked === null || sought === asked || sought !== text.trim()) return;
    setParams(previous => {
      const next = new URLSearchParams(previous);
      if (sought) next.set('q', sought); else next.delete('q');
      return next;
    }, { replace: true });
  }, [sought]); // eslint-disable-line react-hooks/exhaustive-deps
  const channel = selected ?? channelOf(kind, params);
  const type = API_TYPES.find(entry => entry.channel === channel)?.type ?? 'http';
  const at = onList ? params.get('at') : null;
  // Only one alert and Retry for a shared read. Permission searches run
  // locally, but filtering APIs or views makes a separate list request.
  const errorOnPage = onList && !page && (kind === 'permission' || !sought);
  const pane = { closed: page, at, leaf, service, errorOnPage, onPick: node => {
    if (onList && at === node.key) return true;
    navigate(withFilter(branchTo(kind, node.key, kind === 'operation' ? type : null), text.trim()));
    return false;
  } };
  const what = lower(kind === 'operation' ? CHANNEL_MANY[channel] : KIND[kind].many);
  return <nav className={'access-pane access-pane--tree' + (page ? ' access-pane--page' : '')} aria-label={KIND[kind].many}>
    {!page && <div className="access-pane__head">
      <Link className="access-pane__title" to={listTo(kind, { q: text.trim(), type })}>{KIND[kind].many}</Link>
    </div>}
    <div className="access-pane__filters">
      <TextInput className="access-pane__filter" size="xs" type="search" aria-label={TREE.filter(what)} placeholder={TREE.filter(what)}
        leftSection={<IconSearch size={14} stroke={1.75} />} value={text} onChange={event => setText(event.currentTarget.value)} />
      {kind === 'operation' && <NativeSelect className="access-pane__type" size="xs" aria-label={TREE.typeOfApi} value={type}
        data={API_TYPES.map(entry => ({ value: entry.type, label: entry.channel === 'http' ? TREE.overHttp : CHANNEL_MANY[entry.channel] }))}
        onChange={event => navigate(listTo(kind, { q: text.trim(), type: event.currentTarget.value }))} />}
      {kind !== 'permission' && <NativeSelect className="access-pane__show" size="xs" aria-label={TREE.show} value={onList ? showOf(params) ?? '' : ''}
        data={[{ value: '', label: TREE.showAll(what) }, ...SHOWS.map(value => ({ value, label: TREE.shown[value] }))]}
        onChange={event => navigate(withFilter(shownTo(kind, event.currentTarget.value || null, { type: kind === 'operation' ? type : null, at }), text.trim()))} />}
    </div>
    {kind === 'permission' ? <PermissionTree query={sought} pane={pane} />
      : <OperationTree key={channel} channel={channel} query={sought} pane={pane} />}
  </nav>;
}

const Head = ({ kind, name, id = null, words = false, states = [] }) => <header className="access__head access-head">
  <p className="access__kind">{kind}</p>
  <div className="access-head__top"><h1 className={id || words ? 'access__name access__name--words' : 'access__name'}>{name}</h1></div>
  <p className="access-head__state">{id && <span className="access__id">{id}</span>}{states.filter(Boolean).map(state => <span key={state}>{state}</span>)}</p>
</header>;
const dash = <span aria-hidden="true">–</span>;
const ROLE_ORDER = ['owner', 'admin', 'member'];

/** How much of a branch each role gives, and how: by a pattern over it, one permission at a time, or through a parent. */
export function rolesGiving(roles, leaves) {
  const ids = leaves.map(row => row.id);
  return (roles ?? []).map(role => {
    const all = new Set([...(role.direct ?? []), ...(role.inherited ?? []).map(entry => entry.action ?? entry)]);
    const held = ids.filter(id => all.has(id)).length;
    if (!held) return null;
    const own = role.definition ? heldBy(draftOf(role.definition), leaves) : null;
    const patterns = own ? [...new Set(leaves.map(row => own.get(row.id)?.by).filter(Boolean))] : [];
    const direct = new Set(role.direct ?? []);
    // The saved policy does not mark the three roles that come with a place: their ids do.
    const builtIn = role.builtIn ?? ROLE_ORDER.includes(role.id);
    const by = builtIn ? TREE.byPlace : patterns.length ? patterns.map(TREE.byPattern).join(', ') : ids.some(id => direct.has(id)) ? TREE.oneByOne : TREE.throughParent;
    return { id: role.id, name: role.name ?? PLACE[role.id] ?? role.id, held, by, builtIn, pattern: !builtIn && patterns.length > 0 };
  }).filter(Boolean);
}

/** Giving a branch to a role: the role is chosen here, and its Edit opens with the pattern ticked, for review there. */
function GiveToRole({ path, leaves, policy }) {
  const { lock } = useAccessShell();
  const roles = (policy.data?.roles ?? []).filter(role => role.definition && !ROLE_ORDER.includes(role.id));
  const [roleId, setRoleId] = useState('');
  const picked = roleId || roles[0]?.id || '';
  if (lock) return null;
  if (!path) return <p className="access__job">{TREE.giveParts}</p>;
  if (!leaves.some(reachable)) return <p className="access__job">{TREE.giveNone}</p>;
  if (!policy.data) return <p className="access__job">{policy.error ? TREE.giveUnreadable : ''}</p>;
  const give = `?give=${encodeURIComponent(path)}`;
  return <>
    <p className="access__job">{TREE.giveJob(path)}</p>
    <div className="access-give">
      {roles.length > 0 && <>
        <NativeSelect size="xs" aria-label={TREE.giveRole} value={picked} data={roles.map(role => ({ value: role.id, label: role.name ?? role.id }))}
          onChange={event => setRoleId(event.currentTarget.value)} />
        <Button size="xs" component={Link} to={`${linkTo({ kind: 'role', id: picked })}${give}`}>{TREE.giveOpen}</Button>
      </>}
      <Link to={`${NEW_ROLE_PATH}${give}`}>{TREE.giveNew}</Link>
    </div>
  </>;
}

// A pattern with this many permissions or fewer lists them all on its page.
const WHOLE_UP_TO = 60;
/** Every row under a branch, in the order the tree has them: a part that opens further is a line of its own above what it holds. */
const wholeRows = (node, depth = 0) => node.children.flatMap(child => (child.leaf ? [{ child, depth }] : [{ child, depth }, ...wholeRows(child, depth + 1)]));

function PermissionBranch({ at }) {
  const { branch } = useTreeLinks('permission');
  const { given, error, reload } = useTreeOutline('permission');
  const policy = useAccessRead(ACCESS_API, LOG_NAME.policy);
  const tree = useMemo(() => (given ? buildPermissionTree(given) : []), [given]);
  const node = useMemo(() => find(tree, at), [tree, at]);
  const leaves = useMemo(() => (node ? leavesOf(node) : []), [node]);
  const giving = useMemo(() => rolesGiving(policy.data?.roles, leaves), [policy.data, leaves]);
  const { model } = useAccessShell();
  if (error) return <AccessProblem error={error} what={capital(COMMON.thing.permissions)} onRetry={reload} />;
  if (!given) return <LoadingState label={LOG_NAME.permissions} rows={6} />;
  if (!node || node.leaf) return <p className="access__none" role="status">{TREE.noBranch}</p>;
  // A group that holds one app is that app's pattern; one that holds several is given a part at a time.
  const path = node.group ? (node.children.length === 1 && !node.children[0].leaf ? node.children[0].path : null) : node.path;
  const { stats } = node;
  const effects = Object.entries(stats.effects).filter(([, count]) => count);
  const allSensitive = stats.sensitive === stats.permissions;
  // A column is drawn only when some row has something to say in it.
  const rolesOf = child => (child.leaf ? child.leaf.givenBy ?? [] : ROLE_ORDER.filter(role => child.stats[role] > 0));
  const show = {
    count: node.children.some(child => !child.leaf),
    sensitive: stats.sensitive > 0 && !allSensitive,
    roles: node.children.some(child => rolesOf(child).length > 0),
  };
  const people = new Map((model?.index?.roles ?? []).map(row => [row.id, row.peopleCount ?? null]));
  const showPeople = giving.some(row => people.get(row.id) != null);
  return <div className="access__page">
    <Head kind={node.group ? TREE.kindOf.group : TREE.kindOf.branch} name={node.group ? node.label : `${node.path}.*`}
      states={[TREE.permissions(stats.permissions), ...effects.map(([effect, count]) => `${count.toLocaleString()} ${effect}`),
        allSensitive ? TREE.allSensitive : stats.sensitive ? TREE.sensitive(stats.sensitive) : null, TREE.opens(stats.operations)]} />
    {/* Who has this comes first, with the way to give it; what is in it follows. */}
    <Section title={TREE.rolesThatGive} count={policy.data ? giving.length : null}>
      {!policy.data && <p className="access__none">{policy.error ? TREE.giveUnreadable : ''}</p>}
      {policy.data && !giving.length && <p className="access__none">{TREE.noRoleGives}</p>}
      {policy.data && giving.length > 0 && <table className="access-index access-branch__table">
          <thead><tr><th scope="col">{TREE.column.role}</th><th scope="col">{TREE.column.holds}</th><th scope="col">{TREE.column.by}</th>
            {showPeople && <th scope="col" className="access-index__number">{TREE.column.people}</th>}</tr></thead>
          <tbody>{giving.map(row => <tr key={row.id}>
            <th scope="row"><Link className="access-index__name" to={linkTo({ kind: 'role', id: row.id })}>{row.name}</Link></th>
            <td>{row.held === leaves.length ? TREE.all(leaves.length) : TREE.some(row.held, leaves.length)}</td>
            <td className={row.pattern ? 'access__id' : undefined}>{row.by}</td>
            {showPeople && <td className={`access-index__number${people.get(row.id) ? '' : ' access-index__quiet'}`}>{people.get(row.id)?.toLocaleString() ?? ''}</td>}
          </tr>)}</tbody>
        </table>}
    </Section>
    <Section title={TREE.give}><GiveToRole path={path} leaves={leaves} policy={policy} /></Section>
    {/* A pattern short enough to read is shown whole: every permission under it, with who can use each. */}
    {leaves.length <= WHOLE_UP_TO && node.children.some(child => !child.leaf) ? <Section title={TREE.contains} count={leaves.length}>
      <table className="access-index access-branch__table access-branch__table--whole">
        <thead><tr><th scope="col">{TREE.column.permission}</th><th scope="col">{TREE.column.effects}</th>
          {show.sensitive && <th scope="col">{TREE.column.sensitive}</th>}{show.roles && <th scope="col" className="access-index__wide">{TREE.rolesThatGive}</th>}<th scope="col">{TREE.whoCount}</th></tr></thead>
        <tbody>{wholeRows(node).map(({ child, depth }) => {
          const row = child.leaf;
          if (!row) return <tr key={child.key} className="access-branch__under"><th scope="row" colSpan={3 + (show.sensitive ? 1 : 0) + (show.roles ? 1 : 0)} style={{ '--depth': depth }}>
            <Link className="access__id" to={branch(child.key)}>{child.path}.*</Link><span className="access__count">{child.stats.permissions.toLocaleString()}</span></th></tr>;
          const quiet = row.holders?.people === 0 && !row.holders?.screens && !row.holders?.services;
          return <tr key={child.key}>
            <th scope="row" style={{ '--depth': depth }}><Link className="access-index__name access__id" to={linkTo({ kind: 'permission', id: row.id })} aria-label={row.id}>{softId(row.id)}</Link></th>
            <td>{(row.effects ?? []).join(', ')}</td>
            {show.sensitive && <td>{row.sensitive ? TREE.sensitiveWord : ''}</td>}
            {show.roles && <td className="access-index__wide">{rolesOf(child).map(role => PLACE[role]).join(', ')}</td>}
            <td className={quiet ? 'access-index__quiet' : undefined}>{quiet ? COMMON.nobody : row.holders ? holdersText(row.holders) : ''}</td>
          </tr>;
        })}</tbody>
      </table>
    </Section> : <Section title={TREE.contains} count={node.children.length}>
      <table className="access-index access-branch__table">
        <thead><tr><th scope="col">{TREE.column.part}</th>{show.count && <th scope="col" className="access-index__number">{TREE.column.permissions}</th>}<th scope="col">{TREE.column.effects}</th>
          {show.sensitive && <th scope="col">{TREE.column.sensitive}</th>}{show.roles && <th scope="col" className="access-index__wide">{TREE.rolesThatGive}</th>}</tr></thead>
        <tbody>{node.children.map(child => {
          const row = child.leaf;
          const roles = rolesOf(child);
          return <tr key={child.key}>
            <th scope="row">{row ? <Link className="access-index__name access__id" to={linkTo({ kind: 'permission', id: row.id })} aria-label={row.id}>{softId(row.id)}</Link>
              : <Link className="access-index__name access__id" to={branch(child.key)}>{child.path}.*</Link>}</th>
            {show.count && <td className="access-index__number">{row ? '' : child.stats.permissions.toLocaleString()}</td>}
            <td>{(row ? row.effects ?? [] : Object.entries(child.stats.effects).filter(([, count]) => count).map(([effect]) => effect)).join(', ')}</td>
            {show.sensitive && <td>{row ? (row.sensitive ? TREE.sensitiveWord : '') : child.stats.sensitive ? TREE.sensitiveOf(child.stats.sensitive, child.stats.permissions) : ''}</td>}
            {show.roles && <td className="access-index__wide">{roles.map(role => PLACE[role]).join(', ')}</td>}
          </tr>;
        })}</tbody>
      </table>
    </Section>}
  </div>;
}

// One row per permission decision. Subsequent methods share the visible path
// of the first row but every link still announces the complete request.
function OperationTableRows({ items, children }) {
  return endpoints(items).flatMap(group => group.map((row, index) => (
    <tr key={row.id} className={index ? 'access-request-next' : undefined}>
      <th scope="row"><OperationLink className="access-index__name access__id" row={row} methodOnly={index > 0}
        repeated={group.some(other => other !== row && other.operation === row.operation)} /></th>
      {children(row)}
    </tr>
  )));
}

function OperationBranch({ at, channel, kind }) {
  const { branch } = useTreeLinks(kind);
  const [groupId, service = null] = at.split('/');
  const outline = useTreeOutline(kind, channel);
  const rows = useAccessRead(treePath({ channel, group: groupId, service, rows: 1 }), 'operations');
  const group = outline.data?.groups?.find(entry => entry.id === groupId);
  const items = rows.data?.items ?? [];
  const needs = useMemo(() => { const count = new Map(); for (const row of items) if (row.action) count.set(row.action, (count.get(row.action) ?? 0) + 1); return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])); }, [items]);
  if (outline.error || rows.error) return <AccessProblem error={outline.error ?? rows.error} what={TREE.theList(channel)} onRetry={outline.error ? outline.reload : rows.reload} />;
  if (!outline.data || !rows.data) return <LoadingState label={KIND[kind].many} rows={6} />;
  if (!group || (service && !group.services.some(entry => entry.id === service))) return <p className="access__none" role="status">{TREE.noBranch}</p>;
  const word = kind === 'view' ? TREE.column.views : TREE.column.apis;
  const one = kind === 'view' ? TREE.column.view : TREE.column.api;
  const none = items.filter(row => !row.action).length;
  const partial = rows.data.total > items.length;
  return <div className="access__page">
    <Head kind={service ? TREE.kindOf.service : TREE.kindOf.group} name={service ?? group.label} id={null}
      states={[`${rows.data.total.toLocaleString()} ${lower(CHANNEL_MANY[channel])}`, partial ? TREE.incomplete : TREE.permissions(needs.length), !partial && none ? `${none.toLocaleString()} ${TREE.noPermission}` : null]} />
    {partial && <p className="access__row-note">{WARN.groupCut(items.length, lower(CHANNEL_MANY[channel]))}</p>}
    <Section title={TREE.needs} count={partial ? null : needs.length} job={needs.length ? TREE.needsJob : null}>
      {needs.length ? <table className="access-index access-branch__table">
        <thead><tr><th scope="col">{TREE.column.permission}</th><th scope="col" className="access-index__number">{word}</th></tr></thead>
        <tbody>{needs.map(([id, count]) => <tr key={id}><th scope="row"><EntityLink kind="permission" id={id} /></th><td className="access-index__number">{partial ? '?' : count.toLocaleString()}</td></tr>)}</tbody>
      </table> : !partial && <p className="access__none">{COMMON.none}</p>}
    </Section>
    {service ? <Section title={TREE.contains} count={rows.data.total}>
      <table className="access-index access-branch__table">
        <thead><tr><th scope="col">{one}</th><th scope="col">{TREE.column.needs}</th></tr></thead>
        <tbody><OperationTableRows items={items}>{row =>
          <td className={row.action ? undefined : 'access-index__quiet'}>{row.action ? <EntityLink kind="permission" id={row.action} /> : TREE.noPermission}</td>}
        </OperationTableRows></tbody>
      </table>
    </Section> : <Section title={TREE.contains} count={group.services.length}>
      <table className="access-index access-branch__table">
        <thead><tr><th scope="col">{TREE.column.service}</th><th scope="col" className="access-index__number">{word}</th><th scope="col" className="access-index__number">{TREE.column.distinct}</th></tr></thead>
        <tbody>{branchesFirst(group.services, entry => entry.item).map(entry => <tr key={entry.id} className={entry.item ? 'access-branch__direct' : undefined}>
          <th scope="row"><Link className="access-index__name access__id" to={branch(`${group.id}/${entry.id}`)}>{entry.id}</Link></th>
          <td className="access-index__number">{entry.operations.toLocaleString()}</td>
          <td className="access-index__number">{partial ? '?' : new Set(items.filter(row => row.area === entry.id && row.action).map(row => row.action)).size.toLocaleString()}</td>
        </tr>)}</tbody>
      </table>
    </Section>}
  </div>;
}

/** Reads the rows of one group and hands them up. It draws nothing: the page that asked draws what they come to. */
function GroupReader({ channel, group, service = null, onRows }) {
  const read = useAccessRead(treePath({ channel, group, service, rows: 1 }), 'operations');
  useEffect(() => {
    onRows(group, {
      items: read.data?.items ?? [], total: read.data?.total, loading: read.loading,
      error: Boolean(read.error), retry: read.reload,
    });
  }, [group, onRows, read.data, read.error, read.loading, read.reload]);
  return null;
}
/**
 * The rows of every group of a channel, a group at a time: the server lists a
 * group's rows, a thousand at most, and no answer says how each is protected
 * across the whole tree. `rows` is null for a group not read yet.
 */
function useGroupRows(channel, groups, service = null) {
  const [found, setFound] = useState({});
  // An answer that says what is already held changes nothing: a reader that hands over a fresh copy on every render must not start another.
  const same = (a, b) => a && a.total === b.total && a.error === b.error && a.loading === b.loading
    && a.items.length === b.items.length && a.items.every((item, index) =>
      item.id === b.items[index].id && item.access === b.items[index].access && item.unchecked === b.items[index].unchecked);
  const onRows = useCallback((group, rows) => setFound(before => (same(before[`${channel} ${group}`], rows) ? before : { ...before, [`${channel} ${group}`]: rows })), [channel]);
  const rows = Object.fromEntries(groups.map(group => [group.id, found[`${channel} ${group.id}`] ?? null]));
  const readers = groups.map(group => <GroupReader key={`${channel} ${group.id} ${service ?? ''}`} channel={channel} group={group.id} service={service} onRows={onRows} />);
  const done = groups.every(group => rows[group.id] && !rows[group.id].loading);
  const complete = groups.every(group => completeRead(rows[group.id]));
  return { rows, readers, done, complete };
}

const completeRead = read => read && !read.loading && !read.error && read.total === read.items.length;

function GroupNotices({ groups, rows, channel }) {
  const what = lower(CHANNEL_MANY[channel]);
  const prefix = React.useId();
  return groups.map(group => {
    const read = rows[group.id];
    if (!read || read.loading || completeRead(read)) return null;
    const description = prefix + group.id;
    return <p key={group.id} className="access__row-note access__actions" role="status">
      {read.error ? <>
        <span id={description}>{WARN.groupUnread(group.label, what)}</span>
        <Button size="xs" variant="default" aria-describedby={description} onClick={read.retry}>{COMMON.retry}</Button>
      </> : WARN.groupCut(read.items.length, what, group.label)}
    </p>;
  });
}

/** The rows of a tree in one state (`?show=`): every API or view that is open to anyone, say, under the group it is filed in. */
function ShownPage({ kind, channel, show, at }) {
  const [groupId = null, service = null] = at ? at.split('/') : [];
  const outline = useTreeOutline(kind, channel);
  const groups = useMemo(() => catalogGroups(outline.data?.groups).filter(group => !groupId || group.id === groupId), [outline.data, groupId]);
  const { rows, readers, done, complete } = useGroupRows(channel, groups, service);
  const { branch, shown } = useTreeLinks(kind);
  if (outline.error) return <AccessProblem error={outline.error} what={TREE.theList(channel)} onRetry={outline.reload} />;
  if (!outline.data) return <LoadingState label={KIND[kind].many} rows={6} />;
  const kept = groups.map(group => ({ group, list: (rows[group.id]?.items ?? []).filter(row => isShown(row, show)), read: rows[group.id] })).filter(entry => entry.list.length);
  const total = kept.reduce((sum, entry) => sum + entry.list.length, 0);
  const what = lower(CHANNEL_MANY[channel]);
  const place = service ?? groups[0]?.label;

  return <div className="access__page">
    {readers}
    <Head kind={groupId && place ? `${CHANNEL_MANY[channel]} ${TREE.shownIn(place)}` : CHANNEL_MANY[channel]} name={TREE.shown[show]} words
      states={[complete ? TREE.shownCount(total, what) : done ? TREE.incomplete : TREE.counting, !groupId && complete ? counted(kept.length, 'group') : null]} />
    <p className="access-head__summary">{TREE.shownMeans[show]} {groupId && <Link to={shown(show)}>{TREE.showAll(what)}</Link>}</p>
    <GroupNotices groups={groups} rows={rows} channel={channel} />
    {complete && !total ? <p className="access__none" role="status">{TREE.shownNone[show]}</p>
      : (total > 0 || !done) && <table className="access-index access-branch__table access-shown" aria-busy={!done}>
        <thead><tr><th scope="col">{kind === 'view' ? TREE.column.view : TREE.column.api}</th><th scope="col">{TREE.column.service}</th>
          {show !== 'open' && <th scope="col">{TREE.column.needs}</th>}</tr></thead>
        {kept.map(({ group, list, read }) => <tbody key={group.id}>
          {!groupId && <tr className="access-shown__group"><th scope="rowgroup" colSpan={show === 'open' ? 2 : 3}>
            <Link to={shown(show, group.id)}><DomainIcon id={group.id} />{group.label}</Link>{completeRead(read) && <span className="access__count">{list.length.toLocaleString()}</span>}</th></tr>}
          <OperationTableRows items={list}>{row => <>
            <td><Link className="access__id" to={branch(`${group.id}/${row.area}`)}>{row.area}</Link></td>
            {show !== 'open' && <td className={row.action ? undefined : 'access-index__quiet'}>{row.action ? <EntityLink kind="permission" id={row.action} /> : TREE.noPermission}</td>}
          </>}</OperationTableRows>
        </tbody>)}
      </table>}
  </div>;
}

// A state this few stand in is listed on the tree's own page.
const FEW_SHOWN = 12;
/** What stands beside a tree when nothing in it is chosen: what these are, and what each group holds. */
function TreeSummary({ kind, channel }) {
  const { data, given, error, reload } = useTreeOutline(kind, channel);
  const tree = useMemo(() => (given ? buildPermissionTree(given) : []), [given]);
  const { branch, shown } = useTreeLinks(kind);
  const groups = useMemo(() => kind === 'permission' ? [] : catalogGroups(data?.groups), [kind, data]);
  const { rows, readers, done, complete } = useGroupRows(channel, groups);
  if (error) return <AccessProblem error={error} what={TREE.theList(channel)} onRetry={reload} />;
  const number = value => <td className={`access-index__number${value ? '' : ' access-index__quiet'}`}>{value == null ? '…' : value.toLocaleString()}</td>;
  // How many of each group stand in each state, each count the way to its list. Counted from the rows, a group at a time.
  const state = (group, show) => {
    const read = rows[group.id];
    if (!completeRead(read)) {
      const waiting = !read || read.loading;
      return <td className="access-index__number access-index__quiet" aria-label={waiting ? TREE.counting : TREE.incomplete}>{waiting ? '…' : '?'}</td>;
    }
    const value = read.items.filter(row => isShown(row, show)).length;
    return <td className={`access-index__number${value ? '' : ' access-index__quiet'}`}>{value ? <Link to={shown(show, group.id)}>{value.toLocaleString()}</Link> : 0}</td>;
  };
  const all = show => complete ? groups.reduce((sum, group) => sum + rows[group.id].items.filter(row => isShown(row, show)).length, 0) : null;
  return <div className="access__page access-tree-about">
    {kind !== 'permission' && readers}
    <p className="access-tree-about__means">{TREE.about[kind]}</p>
    <p className="access__job">{kind === 'permission' ? TREE.choose : TREE.chooseApi}</p>
    {kind === 'permission' ? tree.length > 0 && <table className="access-index access-branch__table">
      <thead><tr><th scope="col">{TREE.groups}</th><th scope="col" className="access-index__number">{TREE.perGroup.permission}</th>
        <th scope="col" className="access-index__number">{TREE.column.sensitive}</th>{ROLE_ORDER.map(role => <th key={role} scope="col" className="access-index__number">{PLACE[role]}</th>)}
        <th scope="col" className="access-index__number">{TREE.column.opensCount}</th></tr></thead>
      <tbody>{tree.map(group => <tr key={group.key}>
        <th scope="row"><Link className="access-index__name" to={branch(group.key)}><DomainIcon id={group.key} />{group.label}</Link></th>
        {number(group.stats.permissions)}{number(group.stats.sensitive)}{ROLE_ORDER.map(role => <React.Fragment key={role}>{number(group.stats[role])}</React.Fragment>)}{number(group.stats.operations)}
      </tr>)}</tbody>
    </table> : data?.groups?.length > 0 && <table className="access-index access-branch__table">
      <thead><tr><th scope="col">{TREE.groups}</th><th scope="col" className="access-index__number">{TREE.column.services}</th><th scope="col" className="access-index__number">{CHANNEL_MANY[channel]}</th>
        {SHOWS.map(show => <th key={show} scope="col" className="access-index__number">{TREE.shown[show]}</th>)}</tr></thead>
      <tbody>{groups.map(group => <tr key={group.id}>
        <th scope="row"><Link className="access-index__name" to={branch(group.id)}><DomainIcon id={group.id} />{group.label}</Link></th>
        {number(group.services.length)}
        {number(group.operations)}
        {SHOWS.map(show => <React.Fragment key={show}>{state(group, show)}</React.Fragment>)}
      </tr>)}</tbody>
      {/* The whole tree, each figure the way to its list. */}
      <tfoot><tr><th scope="row">{TREE.showAll(lower(CHANNEL_MANY[channel]))}</th><td /><td className="access-index__number">{data.total.toLocaleString()}</td>
        {SHOWS.map(show => { const value = all(show); return <td key={show} className={`access-index__number${value ? '' : ' access-index__quiet'}`}>
          {value == null ? done ? '?' : '…' : value ? <Link to={shown(show)}>{value.toLocaleString()}</Link> : 0}</td>; })}</tr></tfoot>
    </table>}
    <GroupNotices groups={groups} rows={rows} channel={channel} />
    {/* A state that only a few stand in is listed here, so the question is answered without another page. */}
    {kind !== 'permission' && <div className="access__split access-tree-about__few">{SHOWS.filter(show => all(show) > 0 && all(show) <= FEW_SHOWN).map(show => <Section key={show} title={TREE.shown[show]} count={all(show)} job={TREE.shownMeans[show]}>
      <ul className="access-tree-about__list">{endpoints(groups.flatMap(group => rows[group.id].items.filter(row => isShown(row, show))))
        .map(items => <li key={items[0].id}><OperationLinks items={items} /></li>)}</ul>
    </Section>)}</div>}
  </div>;
}

/** The page of a place in a tree (`?at=`), or of the tree itself when nothing is chosen. */
export function BranchPage({ kind, back = false }) {
  const [params] = useSearchParams();
  const at = params.get('at');
  const channel = channelOf(kind, params);
  const type = typeOf(params).type;
  const show = kind === 'permission' ? null : showOf(params);
  const listed = listTo(kind, { q: params.get('q'), type });
  return <div className="access access--entity access--branch">
    {back && <p className="access-branch__back"><Link to={listed}>{TREE.back(kind)}</Link></p>}
    {show && <ShownPage key={`${channel} ${show} ${at ?? ''}`} kind={kind} channel={channel} show={show} at={at} />}
    {!show && !at && <><h1 className="access__title">{kind === 'operation' ? CHANNEL_MANY[channel] : KIND[kind].many}</h1><TreeSummary kind={kind} channel={channel} /></>}
    {!show && at && kind === 'permission' && <PermissionBranch key={at} at={at} />}
    {!show && at && kind !== 'permission' && <OperationBranch key={`${channel} ${at}`} at={at} channel={channel} kind={kind} />}
  </div>;
}

/** The API type switch of the narrow page, kept here so both layouts name the types the same way. */
export const ApiTypeSwitch = ({ value, onChange }) => <SegmentedControl size="xs" aria-label={TREE.typeOfApi} value={value}
  data={API_TYPES.map(entry => ({ value: entry.type, label: entry.channel === 'http' ? TREE.overHttp : CHANNEL_MANY[entry.channel] }))} onChange={onChange} />;
