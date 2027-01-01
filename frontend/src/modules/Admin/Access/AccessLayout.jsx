import { ListShape } from '../../../lib/ui/LoadingLayouts.jsx';
import { DataSlot } from '../../../lib/ui/DataSlot.jsx';
import { useLoadingRegion } from '../../../lib/ui/useLoadingRegion.js';
import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Menu, NativeSelect, TextInput, UnstyledButton } from '@mantine/core';
import { useClickOutside, useHotkeys } from '@mantine/hooks';
import { IconChevronDown, IconSearch } from '@tabler/icons-react';
import { useApiResource } from '../../../lib/hooks/useApiResource.js';
import { useBreadcrumbLabel } from '../shared/breadcrumbLabels.jsx';
import { ACTIONS_PATH, isActionsPath, ACCESS_API, ACCESS_HOME, ENFORCE_PATH, HISTORY_PATH, LIST_PATH, MODE_PATH, GROUPS_PATH, NEW_GROUP_PATH, NEW_ROLE_PATH, WARNINGS_PATH, legacyTarget, linkTo, listTo } from './accessLinks.js';
import { useAccessRead, useSummaryRead } from './useAccessModel.js';
import { ACTIONS, BAR, GROUP, HEADING, HISTORY, KIND, LOG_NAME, MODE, OVERVIEW, PLACE, ROLE_EDIT, SYSTEM, TREE } from './words.js';
import { MapVisits, Shell, useAccessShell, useNameOf } from './accessShell.js';
import { groupName } from './groups.js';
import { AccessLock } from './ChangeReview.jsx';
import { isRefusal, useAccessLock } from './accessLock.js';
import { IndexPane } from './AccessLists.jsx';

export { useAccessShell, useNameOf } from './accessShell.js';
import './Access.scss';
import './AccessFrame.scss';

/** The seven places of the view, in three runs: who, what, what happened. The Overview stands before them. */
export const DESTINATIONS = [
  [{ to: ACCESS_HOME, label: BAR.overview, end: true }],
  [{ to: LIST_PATH.person, label: KIND.person.many, kind: 'person' }, { to: LIST_PATH.screen, label: KIND.screen.many, kind: 'screen' },
    { to: LIST_PATH.service, label: KIND.service.many, kind: 'service' }],
  [{ to: ACTIONS_PATH, label: ACTIONS.title, kind: 'actions' }],
  [{ to: WARNINGS_PATH, label: HEADING.warnings }, { to: HISTORY_PATH, label: HISTORY.title }],
];
const FLAT = DESTINATIONS.flat();
const MODE_WORD = MODE.name;
// An entity's address names its kind in the singular; its place in the bar is the list of that kind.
const ENTITY_SEGMENT = { person: 'person', screen: 'screen', service: 'service', group: 'person', groups: 'person' };

/** Which destination an address belongs to: its own list, or the list of the entity it shows. */
export function destinationOf(pathname) {
  if (isActionsPath(pathname)) return FLAT.find(entry => entry.kind === 'actions');
  const rest = pathname.replace(/\/+$/, '').slice(ACCESS_HOME.length + 1);
  if (!rest) return FLAT[0];
  const [first] = rest.split('/');
  const kind = ENTITY_SEGMENT[first];
  return FLAT.find(entry => entry.to === `${ACCESS_HOME}/${first}`) ?? (kind ? FLAT.find(entry => entry.kind === kind) : null)
    ?? (first === 'system' ? FLAT.find(entry => entry.kind === 'actions') : null);
}

/** `nameOf`, and the read it rests on. */
function useNames(model, { roles }) {
  // The household's own list carries the names people are called by; the access model knows people by id.
  const household = useApiResource('/api/v1/admin/household', { label: LOG_NAME.names });
  const nameOf = useMemo(() => {
    const names = new Map(Object.entries(PLACE).map(([id, word]) => [`role:${id}`, word]));
    for (const row of household.data?.members ?? []) if (row.display_name && row.display_name !== row.username) names.set(`person:${row.username}`, row.display_name);
    for (const row of model?.index?.screens ?? []) if (row.label && row.label !== row.id) names.set(`screen:${row.id}`, row.label);
    for (const row of model?.index?.services ?? []) if (row.label && row.label !== row.id) names.set(`service:${row.id}`, row.label);
    if (roles) for (const row of model?.index?.roles ?? []) if (row?.name && !names.has(`role:${row.id}`)) names.set(`role:${row.id}`, row.name);
    return (kind, id) => (kind === 'group' ? groupName(id) : names.get(`${kind}:${id}`) ?? null);
  }, [household.data, model, roles]);
  return [nameOf, household];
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
  const { data, error } = useAccessRead(ACCESS_API + '/search?' + new URLSearchParams({ query, limit: String(SEARCH_LIMIT) }), LOG_NAME.search);
  const nameOf = useNameOf();
  const readTimer = useLoadingRegion('SearchResults', 'search', error ? 'failed' : !data ? 'loading' : data.results?.length ? 'loaded' : 'empty');
  if (error) return <p className="access-bar__found-none" role="alert">{BAR.searchUnread}</p>;
  if (!data) return <div role="status" aria-label={BAR.searching}><DataSlot timing={readTimer} outcome="loading" name="search" placeholder={SearchResultsShape} /></div>;
  const results = data.results ?? [];
  if (!results.length) return <p className="access-bar__found-none" role="status">{[TREE.nothingMatches(query), TREE.tryFor.anything].join(' ')}</p>;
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
        {BAR.allMatching(kind, query)}</Link>}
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
    <TextInput ref={input} size="xs" type="search" aria-label={BAR.search} placeholder={BAR.search} value={text}
      leftSection={<IconSearch size={14} stroke={1.75} />} rightSection={<kbd className="access-bar__key" aria-hidden="true">/</kbd>}
      aria-expanded={open && Boolean(query)} aria-controls="access-search-results"
      onChange={event => { setText(event.currentTarget.value); setOpen(true); }} onFocus={() => setOpen(true)}
      onKeyDown={event => { if (event.key === 'Escape') { setOpen(false); event.currentTarget.blur(); } }} />
    {open && query && <div className="access-bar__found" id="access-search-results" role="region" aria-label={BAR.results} aria-live="polite">
      <SearchResults key={query} query={query} onPick={close} />
    </div>}
  </div>;
}

/** The mode, said once and in the same place on every page, with the ways to where it is changed and to what Enforce still needs. */
function ModeMenu({ model }) {
  const mode = model?.mode ?? null;
  if (!mode) return null;
  return <Menu position="bottom-end" transitionProps={{ duration: 0 }} classNames={{ item: 'access-bar__mode-item' }}>
    <Menu.Target>
      <UnstyledButton className={`access-bar__mode access-bar__mode--${mode}`} aria-label={BAR.mode(MODE_WORD[mode] ?? mode)}>
        <span className="access-bar__mode-dot" aria-hidden="true" />{MODE_WORD[mode] ?? mode}<IconChevronDown size={12} stroke={2} aria-hidden="true" />
      </UnstyledButton>
    </Menu.Target>
    <Menu.Dropdown>
      <Menu.Item component={Link} to={MODE_PATH}>{BAR.changeMode}</Menu.Item>
      {mode !== 'enforce' && <Menu.Item component={Link} to={ENFORCE_PATH}>{SYSTEM.enforce}</Menu.Item>}
    </Menu.Dropdown>
  </Menu>;
}

/** The bar inside the Access view: the seven places, the search, the mode. */
export function AccessBar({ model }) {
  const { lock } = useAccessShell();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const current = destinationOf(pathname);
  return <div className="access-bar">
    <nav className="access-bar__places" aria-label={OVERVIEW.title}>
      {DESTINATIONS.map((run, index) => <span key={index} className="access-bar__run">
        {run.map(entry => <Link key={entry.to} to={entry.to}
          className={`access-bar__place${current === entry ? ' access-bar__place--current' : ''}`}
          aria-current={current === entry ? 'page' : undefined}>{entry.label}</Link>)}
      </span>)}
    </nav>
    {/* A narrow screen has one control for the same seven places. */}
    <NativeSelect className="access-bar__picker" size="xs" aria-label={BAR.picker} value={current?.to ?? ''}
      data={[...(current ? [] : [{ value: '', label: OVERVIEW.title }]), ...FLAT.map(entry => ({ value: entry.to, label: entry.label }))]}
      onChange={event => { if (event.currentTarget.value) navigate(event.currentTarget.value); }} />
    {!lock?.handover && !isActionsPath(pathname) && <SearchBox key={pathname} />}
    {!lock && <ModeMenu model={model} />}
  </div>;
}

const LISTED = ['person', 'screen', 'service'];
/** A principal or group stands beside the list it came from. */
export function besideOf(pathname) {
  const [first, ...rest] = pathname.replace(/\/+$/, '').slice(ACCESS_HOME.length + 1).split('/');
  // A group stands with the people it is made of.
  if (first === 'group' && rest.length) return { kind: 'person', id: null, group: decodeURIComponent(rest.join('/')) };
  if ([ACCESS_HOME, first, rest.join('/')].join('/') === NEW_GROUP_PATH) return { kind: 'person', id: null, group: null };
  return LISTED.includes(first) && rest.length ? { kind: first, id: decodeURIComponent(rest.join('/')) } : null;
}

/** The crumb each kind is known by: the list an entity belongs to, so the way back is in the breadcrumb. */
function useCrumbs() {
  useBreadcrumbLabel(`${ACCESS_HOME}/person`, KIND.person.many);
  useBreadcrumbLabel(`${ACCESS_HOME}/screen`, KIND.screen.many);
  useBreadcrumbLabel(`${ACCESS_HOME}/service`, KIND.service.many);
  useBreadcrumbLabel(ACTIONS_PATH, ACTIONS.title);
  useBreadcrumbLabel(LIST_PATH.role, ACTIONS.title);
  useBreadcrumbLabel(`${ACCESS_HOME}/role`, ACTIONS.title);
  useBreadcrumbLabel(`${ACCESS_HOME}/new-role`, ACTIONS.title);
  useBreadcrumbLabel(LIST_PATH.permission, ACTIONS.title);
  useBreadcrumbLabel(`${ACCESS_HOME}/permission`, ACTIONS.title);
  useBreadcrumbLabel(LIST_PATH.operation, ACTIONS.title);
  useBreadcrumbLabel(`${ACCESS_HOME}/operation`, ACTIONS.title);
  useBreadcrumbLabel(LIST_PATH.view, ACTIONS.title);
  useBreadcrumbLabel(NEW_ROLE_PATH, ROLE_EDIT.newRole);
  useBreadcrumbLabel(`${ACCESS_HOME}/group`, GROUP.many);
  useBreadcrumbLabel(`${ACCESS_HOME}/groups`, GROUP.many);
  useBreadcrumbLabel(NEW_GROUP_PATH, GROUP.new);
}

const SUMMARY_KEPT_MS = 60_000;
/**
 * The frame every Access page sits in. An older address of the Overview
 * (`?kind=…`, `#access-not-checked`) is sent on to the page that holds it now.
 */
export default function AccessLayout() {
  const location = useLocation();
  const model = useSummaryRead();
  // Actions names roles itself, only from a policy that matches the model it shows.
  const [nameOf, names] = useNames(model.data, { roles: !isActionsPath(location.pathname) });
  useCrumbs();
  const { data, loading, error, reload, refresh } = model;
  const [saves, setSaves] = useState(0);
  const saved = useCallback(() => { setSaves(count => count + 1); reload(); }, [reload]);
  const [fresh, setFresh] = useState(null);
  // Keep only navigation coordinates while a holder's page is open.
  const localVisits = useRef(new Map());
  const mapVisits = useContext(MapVisits) ?? localVisits;
  const held = useAccessLock({ here: location.pathname, opened: (body, asked) => { setFresh(body); if (!asked) return; saved(); if (isRefusal(names.error?.status)) names.reload(); } });
  const { lock, refused } = held;
  // Every other read tells the lock itself (useAccessModel.js); these two are read here, outside what holds the lock.
  useEffect(() => { if (error?.status) void refused(error.status); }, [error, refused]);
  useEffect(() => { if (names.error?.status) void refused(names.error.status); }, [names.error, refused]);
  // Pages opened one after another share the read. One that failed, or is older than a minute, is asked again on the next move.
  const readAt = useRef(Date.now());
  useEffect(() => { readAt.current = Date.now(); }, [data]);
  const at = useRef(location.pathname);
  useEffect(() => {
    if (at.current === location.pathname) return;
    at.current = location.pathname;
    held.moved();
    if (!lock && (error || Date.now() - readAt.current > SUMMARY_KEPT_MS)) reload();
  }, [location.pathname]); // eslint-disable-line react-hooks/exhaustive-deps
  const shell = useMemo(() => ({ mapVisits, model: data ?? null, reloadModel: reload, nameOf, summary: { data: data ?? null, loading, error, reload, refresh }, saves, saved, ...held, fresh }),
    [mapVisits, data, loading, error, reload, refresh, nameOf, saves, saved, held, fresh]);
  const moved = location.pathname.replace(/\/+$/, '') === ACCESS_HOME ? legacyTarget(location.search, location.hash) : null;
  if (moved) return <Navigate to={moved} replace />;
  return <Shell.Provider value={shell}><AccessBody /></Shell.Provider>;
}

function AccessBody() {
  const location = useLocation();
  const { model, lock, retry } = useAccessShell();
  const left = Boolean(lock?.handover);
  const stays = !left || lock.at === location.pathname;
  const map = isActionsPath(location.pathname);
  const beside = left || map ? null : besideOf(location.pathname);
  return (
    <div className="access-shell">
      <AccessBar model={model} />
      <div className={`access-shell__body${beside ? ' access-shell__body--panes' : ''}`}>
        {beside && <IndexPane key={beside.kind} kind={beside.kind} current={beside.id} group={beside.group} />}
        {/* Actions keeps the same page across aliases so the draft and navigation state survive. */}
        <div key={map ? ACTIONS_PATH : location.pathname} className="access-shell__page">
          <AccessLock lock={lock} onRetry={retry} alone={!stays} />
          {stays && <Outlet />}
        </div>
      </div>
    </div>
  );
}

/** An entity address without an id (the kind crumb) opens the list of that kind. */
export function ToList({ kind }) {
  return <Navigate to={LIST_PATH[kind] ?? GROUPS_PATH} replace />;
}

function SearchResultsShape() {
  return <div className="access-bar__found-group" aria-hidden="true"><ListShape count={PER_KIND} detail /></div>;
}
