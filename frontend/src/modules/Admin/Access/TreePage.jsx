import React, { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Button, NativeSelect, SegmentedControl, TextInput } from '@mantine/core';
import { IconSearch } from '@tabler/icons-react';
import { LoadingState } from '@/lib/ui';
import { ACCESS_API, API_TYPES, LIST_PATH, NEW_ROLE_PATH, kindOfOperation, linkTo } from './accessLinks.js';
import PermissionTree, { OperationTree } from './AccessTree.jsx';
import { AccessProblem, EntityLink, Section } from './EntityPage.jsx';
import { buildPermissionTree } from './treeShapes.js';
import { draftOf, heldBy, parsePattern, pathOf, reachable } from './rolePatterns.js';
import { useAccessEntity, useAccessRead } from './useAccessModel.js';
import { useAccessShell, useSettled } from './accessShell.js';
import { CHANNEL_MANY, KIND, PLACE, TREE, WARN } from './words.js';

const lower = word => word.replace(/^(?!APIs)./, letter => letter.toLowerCase());
const leavesOf = node => (node.leaf ? [node.leaf] : node.children.flatMap(leavesOf));
const find = (nodes, key) => { for (const node of nodes) { if (node.key === key) return node; const below = node.children ? find(node.children, key) : null; if (below) return below; } return null; };
const typeOf = params => API_TYPES.find(entry => entry.type === params.get('type')) ?? API_TYPES[0];
const channelOf = (kind, params) => (kind === 'view' ? 'spa' : typeOf(params).channel);
/** The address of a branch's page: the list of its kind, at that place in the tree. */
export const branchTo = (kind, key, type = null) => `${LIST_PATH[kind]}?${new URLSearchParams({ ...(type && type !== 'http' ? { type } : {}), at: key })}`;

/**
 * The tree of a kind standing beside the page of what is chosen in it: the
 * names and one count. A branch opens its page at `?at=`; a permission, an API
 * or a view opens its own address, and stays marked here.
 */
export function TreePane({ kind, leaf = null, page = false }) {
  const [params] = useSearchParams();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [text, setText] = useState(params.get('q') ?? '');
  // The address can name what to look for (the bar's "see all"): the box follows it. The tree is asked once typing pauses.
  const asked = params.get('q') ?? '';
  useEffect(() => { setText(asked); }, [asked]);
  const sought = useSettled(text.trim());
  // An API's own page does not say its type in the address: the API does.
  const entity = useAccessEntity('operation', kind === 'permission' ? null : leaf);
  const onList = pathname.replace(/\/+$/, '') === LIST_PATH[kind];
  const [chosen, setChosen] = useState(null);
  const type = leaf ? (API_TYPES.find(entry => entry.channel === entity.data?.channel)?.type ?? chosen ?? 'http') : onList ? typeOf(params).type : chosen ?? 'http';
  const channel = kind === 'view' ? 'spa' : API_TYPES.find(entry => entry.type === type).channel;
  const at = onList ? params.get('at') : null;
  const pane = { closed: page, at, leaf, service: leaf ? entity.data?.serviceId ?? null : null, onPick: node => { if (onList && at === node.key) return true; navigate(branchTo(kind, node.key, kind === 'operation' ? type : null)); return false; } };
  const what = lower(kind === 'operation' ? CHANNEL_MANY[channel] : KIND[kind].many);
  return <nav className={`access-pane access-pane--tree${page ? ' access-pane--page' : ''}`} aria-label={KIND[kind].many}>
    {!page && <div className="access-pane__head">
      <Link className="access-pane__title" to={LIST_PATH[kind]}>{KIND[kind].many}</Link>
    </div>}
    <TextInput className="access-pane__filter" size="xs" type="search" aria-label={TREE.filter(what)} placeholder={TREE.filter(what)}
      leftSection={<IconSearch size={14} stroke={1.75} />} value={text} onChange={event => setText(event.currentTarget.value)} />
    {kind === 'operation' && <NativeSelect className="access-pane__type" size="xs" aria-label={TREE.typeOfApi} value={type}
      data={API_TYPES.map(entry => ({ value: entry.type, label: entry.channel === 'http' ? TREE.overHttp : CHANNEL_MANY[entry.channel] }))}
      onChange={event => { const next = event.currentTarget.value; setChosen(next); navigate(`${LIST_PATH.operation}${next === 'http' ? '' : `?type=${next}`}`); }} />}
    {kind === 'permission' ? <PermissionTree query={sought} pane={pane} />
      : (!leaf || entity.data || entity.error) && <OperationTree key={channel} channel={channel} query={sought} pane={pane} />}
  </nav>;
}

const Head = ({ kind, name, id = null, states = [] }) => <header className="access__head access-head">
  <p className="access__kind">{kind}</p>
  <div className="access-head__top"><h1 className={id ? 'access__name access__name--words' : 'access__name'}>{name}</h1></div>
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
  const roles = (policy.data?.roles ?? []).filter(role => role.definition && !ROLE_ORDER.includes(role.id));
  const [roleId, setRoleId] = useState('');
  const picked = roleId || roles[0]?.id || '';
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

function PermissionBranch({ at }) {
  const { data, error, reload } = useAccessRead(`${ACCESS_API}/permission-tree`, 'permissions');
  const policy = useAccessRead(ACCESS_API, 'access policy');
  const tree = useMemo(() => (data ? buildPermissionTree(data) : []), [data]);
  const node = useMemo(() => find(tree, at), [tree, at]);
  const leaves = useMemo(() => (node ? leavesOf(node) : []), [node]);
  const giving = useMemo(() => rolesGiving(policy.data?.roles, leaves), [policy.data, leaves]);
  const { model } = useAccessShell();
  if (error) return <AccessProblem error={error} what="The permissions" onRetry={reload} />;
  if (!data) return <LoadingState label="permissions" rows={6} />;
  if (!node || node.leaf) return <p className="access__none" role="status">{TREE.noBranch}</p>;
  // A group that holds one app is that app's pattern; one that holds several is given a part at a time.
  const path = node.group ? (node.children.length === 1 && !node.children[0].leaf ? node.children[0].path : null) : node.path;
  const { stats } = node;
  const effects = Object.entries(stats.effects).filter(([, count]) => count);
  const allSensitive = stats.sensitive === stats.permissions;
  // A column is drawn only when some row has something to say in it.
  const rolesOf = child => (child.leaf ? ROLE_ORDER.filter(role => child.leaf.defaultRoles?.includes(role)) : ROLE_ORDER.filter(role => child.stats[role] > 0));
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
      {!policy.data ? <p className="access__none">{policy.error ? TREE.giveUnreadable : ''}</p> : !giving.length ? <p className="access__none">{TREE.noRoleGives}</p>
        : <table className="access-index access-branch__table">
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
    <Section title={TREE.contains} count={node.children.length}>
      <table className="access-index access-branch__table">
        <thead><tr><th scope="col">{TREE.column.part}</th>{show.count && <th scope="col" className="access-index__number">{TREE.column.permissions}</th>}<th scope="col">{TREE.column.effects}</th>
          {show.sensitive && <th scope="col">{TREE.column.sensitive}</th>}{show.roles && <th scope="col">{TREE.column.byDefault}</th>}</tr></thead>
        <tbody>{node.children.map(child => {
          const row = child.leaf;
          const roles = rolesOf(child);
          return <tr key={child.key}>
            <th scope="row">{row ? <Link className="access-index__name access__id" to={linkTo({ kind: 'permission', id: row.id })}>{row.id}</Link>
              : <Link className="access-index__name access__id" to={branchTo('permission', child.key)}>{child.path}.*</Link>}</th>
            {show.count && <td className="access-index__number">{row ? '' : child.stats.permissions.toLocaleString()}</td>}
            <td>{(row ? row.effects ?? [] : Object.entries(child.stats.effects).filter(([, count]) => count).map(([effect]) => effect)).join(', ')}</td>
            {show.sensitive && <td>{row ? (row.sensitive ? TREE.sensitiveWord : '') : child.stats.sensitive ? TREE.sensitiveOf(child.stats.sensitive, child.stats.permissions) : ''}</td>}
            {show.roles && <td>{roles.map(role => PLACE[role]).join(', ')}</td>}
          </tr>;
        })}</tbody>
      </table>
    </Section>
  </div>;
}

const query = params => new URLSearchParams(Object.entries(params).filter(([, value]) => value)).toString();
function OperationBranch({ at, channel, kind }) {
  const [groupId, service = null] = at.split('/');
  const outline = useAccessRead(`${ACCESS_API}/operation-tree?${query({ channel })}`, 'operations');
  const rows = useAccessRead(`${ACCESS_API}/operation-tree?${query({ channel, group: groupId, service, rows: 1 })}`, 'operations');
  const group = outline.data?.groups?.find(entry => entry.id === groupId);
  const items = rows.data?.items ?? [];
  const needs = useMemo(() => { const count = new Map(); for (const row of items) if (row.action) count.set(row.action, (count.get(row.action) ?? 0) + 1); return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])); }, [items]);
  if (outline.error || rows.error) return <AccessProblem error={outline.error ?? rows.error} what="The list" onRetry={outline.error ? outline.reload : rows.reload} />;
  if (!outline.data || !rows.data) return <LoadingState label={KIND[kind].many} rows={6} />;
  if (!group || (service && !group.services.some(entry => entry.id === service))) return <p className="access__none" role="status">{TREE.noBranch}</p>;
  const word = kind === 'view' ? TREE.column.views : TREE.column.apis;
  const one = kind === 'view' ? TREE.column.view : TREE.column.api;
  const none = items.filter(row => !row.action).length;
  return <div className="access__page">
    <Head kind={service ? TREE.kindOf.service : TREE.kindOf.group} name={service ?? group.label} id={null}
      states={[`${rows.data.total.toLocaleString()} ${lower(CHANNEL_MANY[channel])}`, TREE.permissions(needs.length), none ? `${none.toLocaleString()} ${TREE.noPermission}` : null]} />
    <Section title={TREE.needs} count={needs.length} job={needs.length ? TREE.needsJob : null}>
      {needs.length ? <table className="access-index access-branch__table">
        <thead><tr><th scope="col">{TREE.column.permission}</th><th scope="col" className="access-index__number">{word}</th></tr></thead>
        <tbody>{needs.map(([id, count]) => <tr key={id}><th scope="row"><EntityLink kind="permission" id={id} /></th><td className="access-index__number">{count.toLocaleString()}</td></tr>)}</tbody>
      </table> : <p className="access__none">{TREE.none}</p>}
    </Section>
    {rows.data.total > items.length && <p className="access__row-note">{WARN.groupCut(items.length)}</p>}
    {service ? <Section title={TREE.contains} count={rows.data.total}>
      <table className="access-index access-branch__table">
        <thead><tr><th scope="col">{one}</th><th scope="col">{TREE.column.needs}</th></tr></thead>
        <tbody>{items.map(row => <tr key={row.id}>
          <th scope="row"><Link className="access-index__name access__id" to={linkTo({ kind: kindOfOperation(row), id: row.id })}>{row.operation}</Link></th>
          <td className={row.action ? undefined : 'access-index__quiet'}>{row.action ? <EntityLink kind="permission" id={row.action} /> : TREE.noPermission}</td>
        </tr>)}</tbody>
      </table>
    </Section> : <Section title={TREE.contains} count={group.services.length}>
      <table className="access-index access-branch__table">
        <thead><tr><th scope="col">{TREE.column.service}</th><th scope="col" className="access-index__number">{word}</th><th scope="col" className="access-index__number">{TREE.column.distinct}</th></tr></thead>
        <tbody>{group.services.map(entry => <tr key={entry.id}>
          <th scope="row"><Link className="access-index__name access__id" to={branchTo(kind, `${group.id}/${entry.id}`, kind === 'operation' ? API_TYPES.find(type => type.channel === channel)?.type : null)}>{entry.id}</Link></th>
          <td className="access-index__number">{entry.operations.toLocaleString()}</td>
          <td className="access-index__number">{new Set(items.filter(row => row.area === entry.id && row.action).map(row => row.action)).size.toLocaleString()}</td>
        </tr>)}</tbody>
      </table>
    </Section>}
  </div>;
}

/** What stands beside a tree when nothing in it is chosen: what these are, and what each group holds. */
function TreeSummary({ kind, channel }) {
  const permissions = useAccessRead(kind === 'permission' ? `${ACCESS_API}/permission-tree` : null, 'permissions');
  const operations = useAccessRead(kind === 'permission' ? null : `${ACCESS_API}/operation-tree?${query({ channel })}`, 'operations');
  const tree = useMemo(() => (permissions.data ? buildPermissionTree(permissions.data) : []), [permissions.data]);
  const type = kind === 'operation' ? API_TYPES.find(entry => entry.channel === channel)?.type : null;
  const error = permissions.error ?? operations.error;
  if (error) return <AccessProblem error={error} what="The list" onRetry={permissions.error ? permissions.reload : operations.reload} />;
  const number = value => <td className={`access-index__number${value ? '' : ' access-index__quiet'}`}>{value.toLocaleString()}</td>;
  return <div className="access__page access-tree-about">
    <p className="access-tree-about__means">{TREE.about[kind]}</p>
    <p className="access__job">{kind === 'permission' ? TREE.choose : TREE.chooseApi}</p>
    {kind === 'permission' ? tree.length > 0 && <table className="access-index access-branch__table">
      <thead><tr><th scope="col">{TREE.groups}</th><th scope="col" className="access-index__number">{TREE.perGroup.permission}</th>
        <th scope="col" className="access-index__number">{TREE.column.sensitive}</th>{ROLE_ORDER.map(role => <th key={role} scope="col" className="access-index__number">{PLACE[role]}</th>)}
        <th scope="col" className="access-index__number">{TREE.column.opensCount}</th></tr></thead>
      <tbody>{tree.map(group => <tr key={group.key}>
        <th scope="row"><Link className="access-index__name" to={branchTo(kind, group.key)}>{group.label}</Link></th>
        {number(group.stats.permissions)}{number(group.stats.sensitive)}{ROLE_ORDER.map(role => <React.Fragment key={role}>{number(group.stats[role])}</React.Fragment>)}{number(group.stats.operations)}
      </tr>)}</tbody>
    </table> : operations.data?.groups?.length > 0 && <table className="access-index access-branch__table">
      <thead><tr><th scope="col">{TREE.groups}</th><th scope="col" className="access-index__number">{TREE.column.services}</th><th scope="col" className="access-index__number">{CHANNEL_MANY[channel]}</th></tr></thead>
      <tbody>{operations.data.groups.map(group => <tr key={group.id}>
        <th scope="row"><Link className="access-index__name" to={branchTo(kind, group.id, type)}>{group.label}</Link></th>
        {number(group.services.length)}
        {number(group.operations)}
      </tr>)}</tbody>
    </table>}
  </div>;
}

/** The page of a place in a tree (`?at=`), or of the tree itself when nothing is chosen. */
export function BranchPage({ kind, back = false }) {
  const [params] = useSearchParams();
  const at = params.get('at');
  const channel = channelOf(kind, params);
  const type = typeOf(params).type;
  const listed = kind === 'operation' && type !== 'http' ? LIST_PATH[kind] + '?type=' + type : LIST_PATH[kind];
  return <div className="access access--entity access--branch">
    {back && <p className="access-branch__back"><Link to={listed}>{TREE.back(kind)}</Link></p>}
    {!at ? <><h1 className="access__title">{kind === 'operation' ? CHANNEL_MANY[channel] : KIND[kind].many}</h1><TreeSummary kind={kind} channel={channel} /></>
      : kind === 'permission' ? <PermissionBranch key={at} at={at} /> : <OperationBranch key={`${channel} ${at}`} at={at} channel={channel} kind={kind} />}
  </div>;
}

/** The API type switch of the narrow page, kept here so both layouts name the types the same way. */
export const ApiTypeSwitch = ({ value, onChange }) => <SegmentedControl size="xs" aria-label={TREE.typeOfApi} value={value}
  data={API_TYPES.map(entry => ({ value: entry.type, label: entry.channel === 'http' ? TREE.overHttp : CHANNEL_MANY[entry.channel] }))} onChange={onChange} />;
