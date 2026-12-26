import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { NativeSelect, TextInput } from '@mantine/core';
import { useClickOutside, useHotkeys } from '@mantine/hooks';
import { IconChevronDown, IconSearch } from '@tabler/icons-react';
import { useApiResource } from '../../../lib/hooks/useApiResource.js';
import { useBreadcrumbLabel } from '../shared/breadcrumbLabels.jsx';
import { ACCESS_API, ACCESS_HOME, HISTORY_PATH, LIST_PATH, MODE_PATH, NEW_ROLE_PATH, WARNINGS_PATH, legacyTarget, linkTo, listTo } from './accessLinks.js';
import { useAccessEntity, useAccessModel, useAccessRead } from './useAccessModel.js';
import { KIND, PLACE } from './words.js';
import { Shell, useNameOf, useWide } from './accessShell.js';
import { TreePane } from './TreePage.jsx';
import { IndexPane } from './AccessLists.jsx';

export { useAccessShell, useNameOf } from './accessShell.js';
import './Access.scss';
import './AccessFrame.scss';

/** The ten places of the view, in three runs: who, what, what happened. The Overview stands before them. */
export const DESTINATIONS = [
  [{ to: ACCESS_HOME, label: 'Overview', end: true }],
  [{ to: LIST_PATH.person, label: KIND.person.many, kind: 'person' }, { to: LIST_PATH.screen, label: KIND.screen.many, kind: 'screen' },
    { to: LIST_PATH.service, label: KIND.service.many, kind: 'service' }],
  [{ to: LIST_PATH.role, label: KIND.role.many, kind: 'role' }, { to: LIST_PATH.permission, label: KIND.permission.many, kind: 'permission' },
    { to: LIST_PATH.operation, label: KIND.operation.many, kind: 'operation' }, { to: LIST_PATH.view, label: KIND.view.many, kind: 'view' }],
  [{ to: WARNINGS_PATH, label: 'Warnings' }, { to: HISTORY_PATH, label: 'History' }],
];
const FLAT = DESTINATIONS.flat();
const MODE_WORD = { off: 'Off', warn: 'Warn', enforce: 'Enforce' };
// An entity's address names its kind in the singular; its place in the bar is the list of that kind.
const ENTITY_SEGMENT = { person: 'person', screen: 'screen', service: 'service', role: 'role', permission: 'permission', operation: 'operation', view: 'view' };

/** Which destination an address belongs to: its own list, or the list of the entity it shows. */
export function destinationOf(pathname) {
  const rest = pathname.replace(/\/+$/, '').slice(ACCESS_HOME.length + 1);
  if (!rest) return FLAT[0];
  const [first] = rest.split('/');
  const kind = ENTITY_SEGMENT[first];
  return FLAT.find(entry => entry.to === `${ACCESS_HOME}/${first}`) ?? (kind ? FLAT.find(entry => entry.kind === kind) : null)
    ?? (first === 'new-role' || first === 'system' ? FLAT.find(entry => entry.kind === 'role') : null);
}

function useNames(model) {
  // The household's own list carries the names people are called by; the access model knows people by id.
  const household = useApiResource('/api/v1/admin/household', { label: 'household names' });
  return useMemo(() => {
    const names = new Map(Object.entries(PLACE).map(([id, word]) => [`role:${id}`, word]));
    for (const row of household.data?.members ?? []) if (row.display_name && row.display_name !== row.username) names.set(`person:${row.username}`, row.display_name);
    for (const row of model?.index?.screens ?? []) if (row.label && row.label !== row.id) names.set(`screen:${row.id}`, row.label);
    for (const row of model?.index?.services ?? []) if (row.label && row.label !== row.id) names.set(`service:${row.id}`, row.label);
    return (kind, id) => names.get(`${kind}:${id}`) ?? null;
  }, [household.data, model]);
}

function useDebounced(value, ms = 250) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (value === settled) return undefined;
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]); // eslint-disable-line react-hooks/exhaustive-deps
  return settled;
}

const PER_KIND = 5;
const SEARCH_LIMIT = 50;
const KIND_ORDER = ['person', 'screen', 'service', 'role', 'permission', 'operation', 'view'];

/** What the search found, a few of each kind in the order of the bar, each a link to its page. */
function SearchResults({ query, onPick }) {
  const { data, error } = useAccessRead(`${ACCESS_API}/search?${new URLSearchParams({ query, limit: String(SEARCH_LIMIT) })}`, 'access search');
  const nameOf = useNameOf();
  if (error) return <p className="access-bar__found-none" role="alert">The search could not be read just now.</p>;
  if (!data) return <p className="access-bar__found-none" role="status">Searching…</p>;
  const results = data.results ?? [];
  if (!results.length) return <p className="access-bar__found-none" role="status">Nothing matches “{query}”. Try part of a name, an id, a path or a permission.</p>;
  const more = (data.total ?? results.length) > results.length;
  return <>{KIND_ORDER.map(kind => {
    const rows = results.filter(row => row.kind === kind);
    if (!rows.length) return null;
    return <div key={kind} className="access-bar__found-group" role="group" aria-label={KIND[kind].many}>
      <p className="access-bar__found-kind">{KIND[kind].many}</p>
      <ul>{rows.slice(0, PER_KIND).map(row => {
        const name = nameOf(kind, row.id) ?? (row.label && row.label !== row.id ? row.label : null);
        return <li key={row.id}><Link to={linkTo({ kind, id: row.id })} onClick={onPick}>
          <span className={name ? 'access-bar__found-name' : 'access-bar__found-name access__id'}>{name ?? row.id}</span>
          {name && <span className="access-bar__found-id access__id">{row.id}</span>}
        </Link></li>;
      })}</ul>
      {(rows.length > PER_KIND || more) && <Link className="access-bar__found-all" to={listTo(kind, { q: query })} onClick={onPick}>
        All {KIND[kind].many.replace(/^(?!APIs)./, letter => letter.toLowerCase())} matching “{query}”</Link>}
    </div>;
  })}</>;
}

/** One box across the whole model, on every page. Results drop under it; the page itself never moves. */
export function SearchBox() {
  const location = useLocation();
  // An older address carried the search on the Overview: it opens here with that search in the box.
  const addressed = location.pathname.replace(/\/+$/, '') === ACCESS_HOME ? new URLSearchParams(location.search).get('q') ?? '' : '';
  const [text, setText] = useState(addressed);
  const [open, setOpen] = useState(Boolean(addressed));
  const query = useDebounced(text.trim());
  const input = useRef(null);
  const box = useClickOutside(() => setOpen(false));
  // "/" puts the cursor in the search, unless something is being typed elsewhere.
  useHotkeys([['/', () => input.current?.focus()]]);
  const close = () => { setOpen(false); setText(''); };
  return <div className="access-bar__search" ref={box} role="search">
    <TextInput ref={input} size="xs" type="search" aria-label="Search access" placeholder="Search access" value={text}
      leftSection={<IconSearch size={14} stroke={1.75} />} rightSection={<kbd className="access-bar__key" aria-hidden="true">/</kbd>}
      aria-expanded={open && Boolean(query)} aria-controls="access-search-results"
      onChange={event => { setText(event.currentTarget.value); setOpen(true); }} onFocus={() => setOpen(true)}
      onKeyDown={event => { if (event.key === 'Escape') { setOpen(false); event.currentTarget.blur(); } }} />
    {open && query && <div className="access-bar__found" id="access-search-results" role="region" aria-label="Search results" aria-live="polite">
      <SearchResults key={query} query={query} onPick={close} />
    </div>}
  </div>;
}

/** The mode, said once and in the same place on every page. It is changed on the Overview. */
function ModeLink({ model }) {
  const mode = model?.mode ?? null;
  if (!mode) return null;
  return <Link className={`access-bar__mode access-bar__mode--${mode}`} to={MODE_PATH} aria-label={`Mode: ${MODE_WORD[mode] ?? mode}. Change it on the Overview.`}>
    <span className="access-bar__mode-dot" aria-hidden="true" />{MODE_WORD[mode] ?? mode}<IconChevronDown size={12} stroke={2} aria-hidden="true" />
  </Link>;
}

/** The bar inside the Access view: the ten places, the search, the mode. */
export function AccessBar({ model }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const current = destinationOf(pathname);
  return <div className="access-bar">
    <nav className="access-bar__places" aria-label="Access">
      {DESTINATIONS.map((run, index) => <span key={index} className="access-bar__run">
        {run.map(entry => <Link key={entry.to} to={entry.to}
          className={`access-bar__place${current === entry ? ' access-bar__place--current' : ''}`}
          aria-current={current === entry ? 'page' : undefined}>{entry.label}</Link>)}
      </span>)}
    </nav>
    {/* A narrow screen has one control for the same ten places. */}
    <NativeSelect className="access-bar__picker" size="xs" aria-label="Access page" value={current?.to ?? ''}
      data={[...(current ? [] : [{ value: '', label: 'Access' }]), ...FLAT.map(entry => ({ value: entry.to, label: `Access: ${entry.label}` }))]}
      onChange={event => { if (event.currentTarget.value) navigate(event.currentTarget.value); }} />
    <SearchBox />
    <ModeLink model={model} />
  </div>;
}

const LISTED = ['person', 'screen', 'service', 'role'];
const TREED = { permissions: 'permission', apis: 'operation', views: 'view' };
/** The tree an address belongs beside, where there is room: the tree's own page, or the page of a permission, an API or a view. */
export function treeBesideOf(pathname) {
  const [first, ...rest] = pathname.replace(/\/+$/, '').slice(ACCESS_HOME.length + 1).split('/');
  if (TREED[first] && !rest.length) return { kind: TREED[first], leaf: null };
  if (first === 'permission' && rest.length) return { kind: 'permission', leaf: decodeURIComponent(rest.join('/')) };
  if (first === 'operation' && rest.length) return { kind: 'operation', leaf: decodeURIComponent(rest.join('/')) };
  return null;
}
/** The list an open page belongs beside: a person, screen, service or role, and the new role being made. */
export function besideOf(pathname) {
  const [first, ...rest] = pathname.replace(/\/+$/, '').slice(ACCESS_HOME.length + 1).split('/');
  if (`${ACCESS_HOME}/${first}/${rest.join('/')}` === NEW_ROLE_PATH) return { kind: 'role', id: null };
  return LISTED.includes(first) && rest.length ? { kind: first, id: decodeURIComponent(rest.join('/')) } : null;
}

/** The crumb each kind is known by: the list an entity belongs to, so the way back is in the breadcrumb. */
function useCrumbs() {
  useBreadcrumbLabel(`${ACCESS_HOME}/person`, KIND.person.many);
  useBreadcrumbLabel(`${ACCESS_HOME}/screen`, KIND.screen.many);
  useBreadcrumbLabel(`${ACCESS_HOME}/service`, KIND.service.many);
  useBreadcrumbLabel(`${ACCESS_HOME}/role`, KIND.role.many);
  useBreadcrumbLabel(`${ACCESS_HOME}/permission`, KIND.permission.many);
  useBreadcrumbLabel(`${ACCESS_HOME}/operation`, KIND.operation.many);
  useBreadcrumbLabel(LIST_PATH.operation, KIND.operation.many);
  useBreadcrumbLabel(`${ACCESS_HOME}/view`, KIND.view.many);
  useBreadcrumbLabel(NEW_ROLE_PATH, 'New role');
}

/**
 * The frame every Access page sits in. An older address of the Overview
 * (`?kind=…`, `#access-not-checked`) is sent on to the page that holds it now.
 */
export default function AccessLayout() {
  const location = useLocation();
  const model = useAccessModel();
  const nameOf = useNames(model.data);
  useCrumbs();
  const shell = useMemo(() => ({ model: model.data ?? null, reloadModel: model.reload, nameOf }), [model.data, model.reload, nameOf]);
  const wide = useWide();
  const moved = location.pathname.replace(/\/+$/, '') === ACCESS_HOME ? legacyTarget(location.search, location.hash) : null;
  if (moved) return <Navigate to={moved} replace />;
  const beside = besideOf(location.pathname);
  const treed = wide ? treeBesideOf(location.pathname) : null;
  return <Shell.Provider value={shell}>
    <div className="access-shell">
      <AccessBar model={model.data} />
      {/* With room for both, the list of a kind stays beside whichever of its pages is open. */}
      <div className={`access-shell__body${beside ? ' access-shell__body--panes' : ''}${treed ? ' access-shell__body--tree' : ''}`}>
        {beside && <IndexPane key={beside.kind} kind={beside.kind} current={beside.id} />}
        {treed && <TreePaneFor treed={treed} />}
        <div className="access-shell__page"><Outlet /></div>
      </div>
    </div>
  </Shell.Provider>;
}

/** The tree beside a page. A view's own page is an operation's address, so the tree is the views' once the page says it is one. */
function TreePaneFor({ treed }) {
  const entity = useAccessEntity('operation', treed.kind === 'operation' ? treed.leaf : null);
  const kind = treed.kind === 'operation' && entity.data?.channel === 'spa' ? 'view' : treed.kind;
  return <TreePane key={kind} kind={kind} leaf={treed.leaf} />;
}

/** An entity address without an id (the kind crumb) opens the list of that kind. */
export function ToList({ kind }) {
  return <Navigate to={LIST_PATH[kind]} replace />;
}
