import React, { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { NativeSelect, TextInput, UnstyledButton } from '@mantine/core';
import { useHotkeys } from '@mantine/hooks';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { IconChevronDown, IconChevronRight, IconFilter, IconLayoutDashboard, IconSearch } from '@tabler/icons-react';
import { PublicAuthContext } from '../../Auth/PublicAuthContext.jsx';
import { useAdminNavigationType } from '../../Auth/heldRoute.jsx';
import { useExplorerCatalog } from '../Explorer/useExplorerCatalog.js';
import { inputCount } from '../../../lib/ui/keyboardModality.js';
import { ACCESS_HOME, API_TYPES, NEW_ROLE_PATH } from './accessLinks.js';
import { useAccessShell } from './accessShell.js';
import { ACTIONS_PATH, mapTo, readMapLocation } from './actionMapLinks.js';
import { projectCoverage, selectActionRows, summarizeGroup } from './actionCatalog.js';
import { DomainIcon } from './catalogGroups.js';
import { ActionRoles, useActionRoles } from './ActionRoles.jsx';
import { ActionRows, EntryDetail, useRecords } from './ActionRows.jsx';
import { roleOrder } from './ActionRules.jsx';
import { nextByInitial } from './treeKeys.js';
import { useActionCatalog } from './useActionCatalog.js';
import { ActionReview } from './ActionReview.jsx';
import { CATALOG_REVIEW, ACTIONS, COMMON, INDEX, KIND, MODE, ROLE_EDIT, TREE, capital } from './words.js';
import './ActionMap.scss';

const principals = ['person', 'screen', 'service'];
const caret = <IconChevronDown size={16} stroke={1.8} aria-hidden />;
const kinds = [...principals, 'role'];
const noTarget = { targetId: '', targetType: '', invalidTarget: false };
const noDetail = { permission: '', operation: '' };
const noFilters = { ...noDetail, scope: '', at: '', q: '', show: '', extra: false };
const pages = { id: 'pages', label: ACTIONS.openPages };
const memory = 'access.actions.group';
const searchFocus = 'actions:search';

function selectionOf(state) {
  const colon = state.who.indexOf(':');
  const kind = colon < 0 ? state.who : state.who.slice(0, colon);
  const id = colon < 0 ? '' : state.who.slice(colon + 1);
  const target = state.targetId || state.targetType ? { type: state.targetType, id: state.targetId } : null;
  return { kind, id, target, invalidTarget: state.invalidTarget };
}

function useDesktop(ref) {
  const query = useMemo(() => window.matchMedia?.('(min-width:900px)'), []);
  const [wide, setWide] = useState(query?.matches ?? true);
  const moving = useRef(null);
  useLayoutEffect(() => {
    const measure = () => {
      const active = document.activeElement;
      // Only the selected method and its compact return link trade places.
      if (ref.current?.contains(active) && active.matches('.access-map__body [aria-current="page"], .access-map__entry > a')) {
        moving.current = { active, inputs: inputCount() };
      }
      setWide(query.matches);
    };
    query?.addEventListener?.('change', measure);
    return () => query?.removeEventListener?.('change', measure);
  }, [query, ref]);
  useLayoutEffect(() => {
    const previous = moving.current;
    moving.current = null;
    if (!previous || previous.active.isConnected || previous.inputs !== inputCount() || document.activeElement !== document.body) return;
    const root = ref.current;
    const target = root.querySelector(wide ? '.access-map__body [aria-current="page"]' : '.access-map__entry > a');
    if (target) focusVisibleControl(root, target);
  }, [wide, ref]);
  return wide;
}

// The frame's own sticky bar comes first. Measure the two lines below it so
// long labels and a wrapping target don't cover the next active row.
function useStickyHeader(ref, ready) {
  useLayoutEffect(() => {
    if (!ready || !ref.current) return;
    const root = ref.current;
    const bar = root.closest('.access-shell')?.querySelector('.access-bar');
    const mode = root.querySelector('.access-map__mode');
    const controls = root.querySelector('.access-map__controls');
    const size = () => {
      if (bar) root.style.setProperty('--access-bar-height', bar.offsetHeight + 'px');
      root.style.setProperty('--mode-height', (mode?.offsetHeight ?? 0) + 'px');
      root.style.setProperty('--filters-height', (controls?.offsetHeight ?? 0) + 'px');
    };
    size();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(size);
    if (bar) watch.observe(bar);
    if (mode) watch.observe(mode);
    if (controls) watch.observe(controls);
    return () => watch.disconnect();
  }, [ref, ready]);
}

const categoryRow = '.access-map__group, .access-map__row, .access-map__pair > a, .access-map__pages';

function rowName(row) {
  return row.getAttribute('aria-label')
    ?? (row.querySelector('.access-map__name strong, .access-map__group > span') ?? row).textContent;
}

function movement(event, wide) {
  if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey
    || event.target.matches('input,select,textarea') || event.target.isContentEditable) return;
  const current = event.target.closest('[data-focus]');
  if (!current) return;
  const items = [...event.currentTarget.querySelectorAll('a[data-focus],button[data-focus]')]
    .filter(el => !el.closest('.access-index__edit'));
  const at = items.indexOf(current);
  if (at < 0) return;
  const go = target => {
    if (!target) return;
    event.preventDefault();
    target.focus();
  };
  const index = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[event.key];
  if (items[index]) return go(items[index]);
  if (!current.matches(categoryRow)) return;

  const body = current.closest('.access-map__body');
  const group = current.matches('.access-map__group');
  const expanded = current.getAttribute('aria-expanded');
  const item = current.closest('.access-map__item');
  if (event.key === 'ArrowRight') {
    if (expanded === 'true') {
      const list = group ? body.querySelector('.access-map__rows') : item.querySelector('.access-map__details');
      return go(list?.querySelector(categoryRow));
    }
    if (expanded !== 'false') return;
  } else if (event.key === 'ArrowLeft') {
    if (group && wide) return;
    if (expanded !== 'true' || item?.querySelector('[aria-current="page"]')) {
      if (group) return;
      const parent = !current.matches('.access-map__row') && item?.querySelector('.access-map__row');
      return go(parent || body.querySelector('.access-map__group[aria-expanded="true"]'));
    }
  } else {
    const rows = items.filter(el => el.matches(categoryRow));
    return go(nextByInitial(rows, rows.indexOf(current), event.key, rowName));
  }
  event.preventDefault();
  current.click();
}

// A control can be inside the viewport but behind the sticky strip. Native
// focus only scrolls it into the viewport, so reveal the covered part too.
function revealFocus(root, scroller, target) {
  if (!scroller) return;
  const mode = root.querySelector('.access-map__mode');
  const controls = root.querySelector('.access-map__controls');
  const heading = controls?.querySelector('.access-map__heading');
  // The search label sits above the input that actually receives focus.
  const field = (target.closest('.access-map__search') ?? target).getBoundingClientRect();
  const sticky = [mode, controls, heading]
    .filter(el => el && !el.contains(target) && getComputedStyle(el).position === 'sticky')
    .map(el => el.getBoundingClientRect())
    .filter(box => box.left < field.right && box.right > field.left);
  const edge = Math.max(...sticky.map(box => box.bottom));
  const hidden = edge - field.top;
  if (hidden > 0) scroller.scrollTop -= hidden + 6;
}

function focusVisibleControl(root, target) {
  target.focus();
  revealFocus(root, root.closest('.ds-chrome__main') ?? document.scrollingElement, target);
}

// The router's history key distinguishes two visits to the same filtered list.
function useRestoration(ref, location, ready, selected, wide) {
  const pop = useAdminNavigationType() === 'POP';
  const { mapVisits } = useAccessShell();
  const local = useRef(new Map());
  const history = mapVisits ?? local;
  const restored = useRef(null);
  const opening = useRef(null);
  const afterLayout = useRef(null);
  const pendingSearch = useRef(null);
  // The map and its independently authorized Explorer link arrive separately.
  // Keep the original position until the link mounts, even on a short page.
  useLayoutEffect(() => {
    const previous = pop && history.current.get(location.key);
    if (previous?.focus === searchFocus) {
      pendingSearch.current = { active: history.origin ?? document.activeElement, inputs: history.inputs ?? inputCount() };
      return () => { pendingSearch.current = null; };
    }
    if (!previous?.focus?.startsWith('explorer:')) return;
    history.pending = { ...previous, key: location.key, inputs: history.inputs ?? inputCount() };
    return () => { history.pending = null; };
  }, [history, location.key, pop]);
  useLayoutEffect(() => {
    if (restored.current === location.key) return;
    if (ready) restored.current = location.key;
    const root = ref.current;
    const scroller = root.closest('.ds-chrome__main') ?? document.scrollingElement;
    const row = opening.current;
    const sameRow = row && row.visits === history.current && row.key !== location.key && row.inputs === inputCount()
      && document.activeElement?.dataset.focus === row.focus;
    // The Access bar can keep its focus across the move. A different control
    // chosen during the read takes precedence over the saved search.
    const pending = pendingSearch.current;
    const active = document.activeElement;
    const interrupted = pending && (pending.inputs !== inputCount()
      || (active !== pending.active && active !== document.body && active !== root.closest('.admin-content')));
    const previous = ready && !history.pending && !interrupted && (pop ? history.current.get(location.key) : sameRow && row);
    if (ready) opening.current = null;
    if (previous) {
      const control = [...root.querySelectorAll('[data-focus]')].find(el => el.dataset.focus === previous.focus);
      // Back can return to GET with the departing POST link saved as focus.
      // On a phone neither method is mounted beside the selected detail.
      const fallback = !control && !wide && selected && previous.focus && root.querySelector('.access-map__entry > a');
      const moved = fallback || (control && previous.wide !== undefined && previous.wide !== wide);
      if (moved) {
        focusVisibleControl(root, fallback || control);
        // Admin resets the main scroll on a pathname change after this
        // layout effect. Preserve the position native focus just revealed.
        if (scroller && location.pathname !== ACTIONS_PATH) {
          afterLayout.current = { scroller, top: scroller.scrollTop, inputs: inputCount() };
        }
      } else if (control) {
        control.focus({ preventScroll: true });
      }
      if (!fallback && previous.wide === wide && scroller && Number.isFinite(previous.top)) {
        scroller.scrollTop = previous.top;
        if (previous.focus === searchFocus && control) revealFocus(root, scroller, control);
        if (sameRow || location.pathname !== ACTIONS_PATH) {
          afterLayout.current = { scroller, top: scroller.scrollTop, inputs: inputCount() };
        }
      }
    }
    // Reveal a deep link once, after the actual list and its sticky header
    // have mounted. A return trip or an interrupted visit owns its position.
    // A result chosen in Search access arrives as a PUSH. A new input
    // during the catalog read takes precedence over that initial selection.
    let cancelReveal;
    const unchanged = history.inputs === undefined || history.inputs === inputCount();
    if (ready && selected && (pop || unchanged) && !previous?.focus && !history.pending && !interrupted && !row
      && (!active || active === document.body || active === root.closest('.admin-content'))) {
      const current = root.querySelector('.access-map__body [aria-current="page"]');
      if (current && scroller) {
        const bottom = Math.min(window.innerHeight, scroller.getBoundingClientRect().bottom);
        if (pop || current.getBoundingClientRect().bottom > bottom) current.scrollIntoView?.({ block: 'start' });
        revealFocus(root, scroller, current);
        afterLayout.current = { scroller, top: scroller.scrollTop, inputs: inputCount() };
        // The font can move the row without changing the sticky header's size.
        // Check once, unless the visitor has taken over the scroll or focus.
        if (document.fonts?.status === 'loading') {
          const { top, inputs } = afterLayout.current;
          let cancelled = false;
          cancelReveal = () => {
            cancelled = true;
            scroller.removeEventListener('wheel', cancelReveal, true);
          };
          scroller.addEventListener('wheel', cancelReveal, { capture: true, passive: true });
          document.fonts.ready.then(() => {
            if (!cancelled && inputs === inputCount() && active === document.activeElement
              && top === scroller.scrollTop && current === root.querySelector('.access-map__body [aria-current="page"]')) {
              revealFocus(root, scroller, current);
            }
            cancelReveal();
          });
        }
      }
    }
    // Removing the preceding page's inline article can move the newly
    // focused row up behind the sticky controls. Leave visible rows still.
    if (ready && selected && !pop && !interrupted && active?.getAttribute('aria-current') === 'page'
      && active.dataset.focus === selected && root.contains(active)) {
      revealFocus(root, scroller, active);
    }
    const remember = event => {
      if (history.pending) {
        if (event.type === 'scroll' && !scroller.scrollTop) return;
        history.pending = null;
      }
      if (event.type === 'focusin') revealFocus(root, scroller, event.target);
      const focus = event.target.closest?.('[data-focus]')?.dataset.focus;
      if (event.type === 'click' && location.pathname !== ACTIONS_PATH && event.target.closest('.access-map__row, .access-map__pair a[data-focus]')) {
        opening.current = { visits: history.current, key: location.key, focus, top: scroller?.scrollTop, inputs: inputCount(), wide };
      }
      const old = history.current.get(location.key);
      history.current.set(location.key, { ...old, focus: focus ?? old?.focus, top: scroller?.scrollTop, wide });
      if (history.current.size > 100) history.current.delete(history.current.keys().next().value);
    };
    // Opening a row can keep the very same button focused. Save this visit
    // even if neither a focus nor a scroll event follows the navigation.
    if (ready && !history.pending) remember({ target: document.activeElement });
    root.addEventListener('click', remember, true);
    root.addEventListener('focusin', remember);
    scroller?.addEventListener('scroll', remember);
    return () => {
      cancelReveal?.();
      root.removeEventListener('click', remember, true);
      root.removeEventListener('focusin', remember);
      scroller?.removeEventListener('scroll', remember);
      restored.current = null;
      afterLayout.current = null;
    };
  }, [ready, location.key, location.pathname, pop, ref, history, selected, wide]);
  // A legacy address changes pathname even for an in-place row expansion.
  // Correct only the frame's reset, once, before the next user interaction.
  useEffect(() => {
    const saved = afterLayout.current;
    afterLayout.current = null;
    if (saved && saved.inputs === inputCount() && saved.scroller.scrollTop === 0) {
      saved.scroller.scrollTop = saved.top;
    }
  }, [ready, location.key, history]);
  return history;
}

function Picker({ map, switchTo }) {
  const { state, model, selection, nameOf } = map;
  const index = model.index ?? {};
  const labels = { person: index.people, screen: index.screens, service: index.services,
    role: map.roleRoster?.slice().sort(roleOrder) };
  const missing = kinds.includes(selection.kind) && !labels[selection.kind]?.some(row => row.id === selection.id);
  return <NativeSelect unstyled rightSection={caret} label={ACTIONS.looking} value={state.who} onChange={event => switchTo(event.target.value)}>
      <option value="everyone">{ACTIONS.everyone}</option>
      <option value="roles">{ACTIONS.allRoles}</option>
      {(map.canCreate || selection.kind === 'new') && <option value="new" disabled={!map.canCreate}>{ROLE_EDIT.newRole}</option>}
      {missing && <option value={state.who}>{selection.id}</option>}
      {kinds.map(kind => <optgroup key={kind} label={KIND[kind].many}>
        {labels[kind]?.map(row => <option key={row.id} value={kind + ':' + row.id}>
          {nameOf(kind, row.id) || (kind !== 'role' && (row.name || row.label)) || row.id}
        </option>)}
      </optgroup>)}
  </NativeSelect>;
}

function targetChoices(answer) {
  const targets = new Map();
  const add = (type, item) => {
    if (!type || !item?.id) return;
    const key = JSON.stringify([type, item.id]);
    targets.set(key, { key, type, id: item.id, name: item.label || item.id });
  };
  for (const row of [...answer.permissions, ...answer.operations]) {
    for (const limit of row.limits ?? []) {
      if (limit.kind === 'target') for (const item of limit.only ?? limit.except ?? []) add(limit.type, item);
    }
  }
  if (answer.target) add(answer.target.type, answer.target);
  return [...targets.values()];
}

function Target({ map, change, clear }) {
  const { selection, answer } = map;
  const { target, invalidTarget } = selection;
  const [choices, setChoices] = useState([]);
  const { custom, setCustom } = map;
  const [type, setType] = useState(target?.type ?? '');
  const [id, setId] = useState(target?.id ?? '');
  useLayoutEffect(() => {
    if (answer) setChoices(old => {
      const known = new Map(old.map(item => [item.key, item]));
      for (const item of targetChoices(answer)) known.set(item.key, item);
      return [...known.values()];
    });
  }, [answer]);
  const key = target ? JSON.stringify([target.type, target.id]) : '';
  const selected = choices.find(item => item.key === key);
  const update = (targetType, targetId) => {
    setCustom(false);
    change({ ...noTarget, targetType, targetId });
  };
  const choose = event => {
    const key = event.target.value;
    if (key === 'custom') {
      setCustom(true);
      setType(target?.type ?? '');
      setId(target?.id ?? '');
    } else {
      const item = choices.find(choice => choice.key === key);
      update(item?.type ?? '', item?.id ?? '');
    }
  };
  return <div className="access-map__target">
    <NativeSelect unstyled rightSection={caret} label={ACTIONS.target} value={custom ? 'custom' : key} onChange={choose}>
        <option value="">{ACTIONS.anyTarget}</option>
        {choices.map(item => <option key={item.key} value={item.key}>{item.name}</option>)}
        {target && !selected && <option value={key}>{target.id}</option>}
        <option value="custom">{ACTIONS.custom}</option>
    </NativeSelect>
    {clear}
    {custom && <form onSubmit={event => {
      event.preventDefault();
      if (type.trim() && id.trim()) update(type, id);
    }}>
      <TextInput unstyled label={ACTIONS.targetType} required withAsterisk={false} maxLength={512} value={type} onChange={event => setType(event.target.value)} />
      <TextInput unstyled label={ACTIONS.targetId} required withAsterisk={false} maxLength={512} value={id} onChange={event => setId(event.target.value)} />
      <UnstyledButton unstyled type="submit" disabled={!type.trim() || !id.trim()}>{ACTIONS.verify}</UnstyledButton>
    </form>}
    {invalidTarget && <span role="alert">{ACTIONS.malformed}</span>}
    {answer?.target?.verified === false && <span>{ACTIONS.unverified}</span>}
  </div>;
}

function RoleControls({ map, roles, change, switchTo }) {
  const { state } = map;
  const [expanded, setExpanded] = useState(false);
  const search = useRef(null);
  const show = expanded || Boolean(state.roleQuery) || roles.roster?.length > 8;
  const focus = () => {
    if (show) search.current?.focus();
    else setExpanded(true);
  };
  useHotkeys([['/', focus]]);
  useLayoutEffect(() => {
    if (expanded) search.current?.focus();
  }, [expanded]);
  return <div className="access-map__controls access-map__role-controls">
    <div className="access-map__heading">
      <h1 className="access__title">{ACTIONS.title}</h1>
      <span>{ACTIONS.allRoles}</span>
      {roles.roster && roles.canCreate && <Link className="access-list__new"
        to={mapTo({ ...state, who: 'new', edit: false })}>{ROLE_EDIT.newRole}</Link>}
    </div>
    <Picker map={map} switchTo={switchTo} />
    {show ? <TextInput unstyled ref={search} type="search" className="access-map__role-search"
      aria-label={INDEX.filter('role')} placeholder={INDEX.filter('role')} value={state.roleQuery}
      leftSection={<IconSearch size={18} aria-hidden />} onChange={event => change({ roleQuery: event.target.value }, true)} />
      : <UnstyledButton unstyled onClick={focus}><IconSearch size={18} aria-hidden />{INDEX.filter('role')}</UnstyledButton>}
  </div>;
}

function Controls({ map, change, switchTo, wide, count, hasTarget, hasRules, clear }) {
  const { state, selection } = map;
  const modes = { all: ACTIONS.all, pages: ACTIONS.pages, apis: KIND.operation.many };
  const setMode = mode => change({ ...noDetail, mode, scope: '', at: '', group: '' });
  const headingClear = !hasRules && !hasTarget && clear;
  const search = useRef(null);
  useHotkeys([['/', () => search.current?.focus()]]);
  // Typing can move the results without a new focus event. Reveal the field
  // once for that edit, leaving deliberate scrolling alone.
  useLayoutEffect(() => {
    const field = search.current;
    if (field !== document.activeElement) return;
    const root = field.closest('.access-map');
    revealFocus(root, root.closest('.ds-chrome__main') ?? document.scrollingElement, field);
  }, [state.q]);
  return <div className="access-map__controls">
    <div className="access-map__heading">
      <h1 className="access__title">{ACTIONS.title}</h1>
      <span>{count}</span>
      {(selection.kind === 'everyone' || headingClear) && <div className="access-map__links">
        {selection.kind === 'everyone' && <Link className="access-map__all-roles"
          to={mapTo({ ...state, ...noTarget, who: 'roles', edit: false, give: '', roleQuery: '' })}>{ACTIONS.allRoles}</Link>}
        {headingClear}
      </div>}
    </div>
    <TextInput unstyled className="access-map__search" label={ACTIONS.search}
      leftSection={<IconSearch size={18} aria-hidden />} ref={search} type="search" data-focus={searchFocus} value={state.q}
      placeholder={ACTIONS.prompt} onChange={event => change({ ...noDetail, q: event.target.value }, true)} />
    {wide ? <div className="access-map__modes" role="group" aria-label={ACTIONS.show}>
      <span>{ACTIONS.show}</span>
      <div>{Object.entries(modes).map(([mode, label]) => <UnstyledButton unstyled type="button" key={mode}
        aria-pressed={state.mode === mode} onClick={() => setMode(mode)}>{label}</UnstyledButton>)}</div>
    </div> : <NativeSelect unstyled className="access-map__show" rightSection={caret} label={ACTIONS.show} value={state.mode} onChange={event => setMode(event.target.value)}>
      {Object.entries(modes).map(([mode, label]) => <option key={mode} value={mode}>{label}</option>)}
    </NativeSelect>}
    <Picker map={map} switchTo={switchTo} />
    {hasTarget && <Target key={state.who + '/' + map.model.policyRevision} map={map} change={change}
      clear={!hasRules && clear} />}
    {hasRules && <div className="access-map__filters">
      {state.mode === 'apis' && <NativeSelect unstyled className="access-map__api-type" rightSection={caret} label={TREE.typeOfApi} value={state.type}
        onChange={event => change({ ...noDetail, group: '', type: event.target.value })}>
        {API_TYPES.map(({ type, channel }) => <option key={type} value={type}>{channel === 'http' ? TREE.overHttp : ACTIONS.channel[channel]}</option>)}
      </NativeSelect>}
      <NativeSelect unstyled rightSection={caret} label={ACTIONS.rules} value={state.show}
        onChange={event => change({ ...noDetail, show: event.target.value })}>
        <option value="">{ACTIONS.all}</option>
        {Object.entries(ACTIONS.filter).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </NativeSelect>
      {clear}
    </div>}
  </div>;
}

const isDefaultList = state => state.mode === 'all' && !state.q && !state.at && !state.scope && !state.extra && !state.show;

function outlineOf({ catalog, state, filtered }) {
  const rows = [...filtered.actions, ...filtered.pages, ...filtered.operations];
  const groups = catalog.groups.map(group => ({ ...group, label: group.label ?? capital(group.id), rows: rows.filter(row => row.group === group.id) }))
    .filter(group => group.rows.length);
  if (isDefaultList(state)) {
    groups.unshift({ ...pages, rows: catalog.operations.filter(row => row.channel === 'spa') });
  }
  return groups;
}

function figures(group, map) {
  const { catalog, selection, coverage } = map;
  const principal = principals.includes(selection.kind);
  const rules = item => item.channel ? (item.access === 'protected' ? catalog.byPermission.get(item.action) : null) : item;
  const defaultList = isDefaultList(map.state);
  const rows = defaultList ? group.rows.filter(item => !item.channel) : group.rows.filter(rules);
  const counts = summarizeGroup(rows, {
    rolesOf: item => rules(item).roles,
    statusOf: item => (item.channel ? coverage.operation(item) : coverage.permission(item.id)).status,
    extraOf: item => item.channel ? item.alsoNeeds?.some(id => !item.additionalActionConditions?.[id]) : item.extra > 0,
    conditionalOf: item => item.channel ? Boolean(item.additionalActionConditions) : item.conditionalExtra > 0,
  });
  const { total, roles, covered, notCovered, depends, unknown, extra, conditionalExtra } = counts;
  const outcomes = { covered, not_covered: notCovered, depends, unknown };
  const { nameOf } = map;
  let summary;
  if (principal) summary = Object.entries(outcomes).filter(([, count]) => count).map(([key, count]) => ACTIONS.filterFor(ACTIONS.totals[key], count));
  else if (!roles) summary = [ACTIONS.roleUnknown];
  else {
    const named = role => nameOf('role', role.id) || role.id;
    const ordered = roles.slice().sort(roleOrder);
    const every = ordered.filter(role => role.count === total);
    summary = [...(every.length ? [ACTIONS.allFor(every.map(named), total)] : []),
      ...ordered.filter(role => role.count !== total).map(role => ACTIONS.filterFor(named(role), TREE.some(role.count, total)))];
  }
  if (extra) summary.push(ACTIONS.second(extra));
  if (conditionalExtra) summary.push(ACTIONS.conditionalSecond(conditionalExtra));
  const role = selection.kind === 'role' && roles?.find(item => item.id === selection.id);
  const count = principal ? (unknown ? ACTIONS.statuses.unknown : TREE.some(covered, total))
    : selection.kind === 'role' ? (roles ? TREE.some(role?.count ?? 0, total) : ACTIONS.statuses.unknown) : group.rows.length;
  const roleCounts = !principal && group.id !== pages.id && roles?.length > 0;
  if (defaultList && group.id !== pages.id && !principal && selection.kind !== 'role') {
    return { summary, roleCounts, count: rows.length || ACTIONS.otherApis(group.rows.length) };
  }
  return { roleCounts, summary: group.id === pages.id ? [] : summary, count: group.id === pages.id ? group.rows.length : count };
}

function GroupList({ map, groups, navigation, active, wide, change, renderMark }) {
  const { state } = map;
  const figuresByGroup = groups.map(group => ({ group, ...figures(group, map) }));
  const selectedGroup = figuresByGroup.find(({ group }) => group.id === active?.id);
  const list = group => <ActionRows group={group} rows={group.rows} detail={state.permission}
    map={map} navigation={navigation} renderMark={renderMark} />;
  return <div className="access-map__body">
    <nav aria-label={ACTIONS.groups}>
      <div className="access-map__filter">
        <strong>{ACTIONS.groups}</strong>
        <UnstyledButton unstyled aria-pressed={state.extra} onClick={() => change({ ...noDetail, extra: !state.extra })}>
          <IconFilter size={16} aria-hidden />{ACTIONS.extra}
        </UnstyledButton>
      </div>
      {!wide && figuresByGroup.some(item => item.roleCounts) && <small className="access-map__note">{ACTIONS.roleCounts}</small>}
      {figuresByGroup.map(({ group, summary, count }) => {
        const selected = active?.id === group.id;
        return <div key={group.id}>
          <UnstyledButton unstyled className="access-map__group" data-focus={group.id} aria-expanded={selected}
            onClick={() => group.id === pages.id ? change({ ...noDetail, mode: 'pages', group: '' })
              : change({ ...noDetail, group: !wide && selected ? '' : group.id })}>
            {!wide && <IconChevronRight size={16} aria-hidden />}
            {group.id === pages.id ? <IconLayoutDashboard size={18} aria-hidden /> : <DomainIcon id={group.id} />}
            <span>{group.label}</span><span>{count}</span>
            {!wide && summary.length > 0 && <small>{summary.map((text, index) => <React.Fragment key={text}>{index > 0 && ' '}<span>{text}{index < summary.length - 1 && ' ·'}</span></React.Fragment>)}</small>}
          </UnstyledButton>
          {!wide && selected && list(group)}
        </div>;
      })}
    </nav>
    {wide && active && <div>
      <div className="access-map__lead">
        <h2>{active.label}</h2>{selectedGroup.summary.map(text => <span key={text}>{text}</span>)}
        {selectedGroup.roleCounts && <small className="access-map__note">{ACTIONS.roleCounts}</small>}
      </div>
      {list(active)}
    </div>}
  </div>;
}

function preferred(groups, state, catalog, wide, previous, entry) {
  const match = id => groups.find(group => group.id === id && id !== pages.id);
  const target = catalog.byPermission.get(state.permission)?.group || entry?.group || state.at.split('/')[0] || state.group;
  if (match(target)) return match(target);
  // On a compact return, mount the group that held the saved method before
  // restoring its focus. A new compact visit has no such saved control.
  if (!wide && !state.q && !state.scope) return catalog.byOperation.has(previous?.focus) ? match(previous.group) : null;
  if (!target && match(previous?.group)) return match(previous.group);
  let saved;
  try { saved = sessionStorage.getItem(memory); } catch { saved = null; }
  return (!target && match(saved)) || match('services') || groups.find(group => group.id !== pages.id);
}

export default function ActionsPage(props) {
  const location = useLocation();
  const route = readMapLocation(location);
  const auth = useContext(PublicAuthContext);
  // Scoped sign-in remounts Admin on a pathname change. Resolve role aliases
  // before opening the editor so filters, detail links and Duplicate stay in it.
  const path = location.pathname.replace(/\/+$/, '').toLowerCase();
  const roleAlias = path === ACTIONS_PATH || path === NEW_ROLE_PATH
    || path === ACCESS_HOME + '/new-role' || path.startsWith(ACCESS_HOME + '/role/');
  if (auth?.data?.sessionMode === 'scoped' && location.pathname !== ACTIONS_PATH && roleAlias
      && (route.who === 'new' || route.who.startsWith('role:'))) {
    const params = new URLSearchParams(location.search);
    params.set('who', route.who);
    return <Navigate replace to={{ pathname: ACTIONS_PATH, search: '?' + params, hash: location.hash }} />;
  }
  return <ActionsMap {...props} location={location} route={route} />;
}

function ActionsMap({ renderRole, renderMark, roleName, location, route }) {
  const navigate = useNavigate();
  const root = useRef(null);
  const wide = useDesktop(root);
  const shell = useAccessShell();
  const selection = selectionOf(route);
  const [draft, setDraft] = useState(null);
  const targetKey = JSON.stringify([route.who, route.targetType, route.targetId]);
  const custom = draft === targetKey || Boolean(route.invalidTarget);
  const setCustom = on => setDraft(on ? targetKey : null);
  const reads = useActionCatalog(selection);
  const entry = reads.catalog?.byOperation.get(route.operation);
  // A legacy operation address has no channel. Preserve its query while
  // displaying the correct list. Children of an expanded action stay there.
  const oldEntry = location.pathname.startsWith(ACCESS_HOME + '/operation/');
  const type = API_TYPES.find(item => item.channel === entry?.channel)?.type;
  const state = entry && oldEntry ? { ...route, mode: entry.channel === 'spa' ? 'pages' : 'apis',
    type: type ?? route.type } : { ...route };
  const filtered = reads.catalog && selection.kind !== 'roles' ? selectActionRows(reads.catalog, state) : null;
  // All folds a protected API into its primary action. Use the same match
  // as the visible list, including branches named by permission path.
  if (wide && type && state.mode === 'all' && !state.permission && filtered?.matchingUses.has(entry)) {
    const parent = filtered.actions.find(row => row.id === entry.action)
      ?? filtered.actions.find(row => entry.alsoNeeds?.includes(row.id));
    if (parent) state.permission = parent.id;
  }
  const map = { ...reads, state, selection, custom, setCustom, filtered };
  const roles = useActionRoles(map);
  map.roleRoster = roles.roster;
  map.canCreate = !roles.editing.policy || roles.canCreate;
  // Where no policy is read to match against, the names are the summary's own, as its counts are.
  const summaryName = id => (roles.enabled ? null : map.model?.index?.roles?.find(row => row?.id === id)?.name);
  map.nameOf = (kind, id) => shell.nameOf(kind, id) ?? (kind === 'role' ? roles.nameOf(id) ?? roleName?.(id) ?? summaryName(id) ?? null : null);
  if (custom) map.coverage = projectCoverage(null);
  const { catalog, blocked, model } = map;
  useStickyHeader(root, Boolean(catalog));
  const listing = selection.kind === 'roles';
  const history = useRestoration(root, location, Boolean(catalog && (!listing || roles.editing.policy)), entry?.id, wide);
  const groups = catalog && !listing ? outlineOf(map) : [];
  const active = catalog && !listing ? preferred(groups, state, catalog, wide, history.current.get(location.key), entry) : null;
  const missing = (state.operation && !entry) || (state.permission && !catalog?.byPermission.has(state.permission));
  // One verified catalog serves the current HTTP detail across method and
  // path changes. Leaving that detail ends the read and drops its result.
  const httpDetail = !blocked && !listing && !missing && entry?.channel === 'http';
  map.explorerCatalog = useExplorerCatalog(null, httpDetail).catalog;
  const inline = wide && !missing && entry && active?.rows.some(row => row === entry
    || (!row.channel && row.id === state.permission && filtered.matchingUses.has(entry)
      && (catalog.uses.get(row.id).includes(entry) || catalog.alsoNeededFor.get(row.id).includes(entry))));
  map.records = useRecords({ ...map, inline });
  useLayoutEffect(() => {
    if (active) {
      const previous = history.current.get(location.key);
      history.current.set(location.key, { ...previous, group: active.id });
    }
    if (!active || state.q || state.at || state.scope || state.mode !== 'all' || state.extra || state.show) return;
    try { sessionStorage.setItem(memory, active.id); } catch { /* Storage is optional. */ }
  }, [history, location.key, active?.id, state.q, state.at, state.scope, state.mode, state.extra, state.show]);
  const change = (patch, replace = false) => {
    navigate(mapTo({ ...state, ...patch }), { replace });
  };
  const switchTo = who => {
    setDraft(null);
    if (who === state.who) return;
    change({ ...noTarget, who, edit: false, give: '', roleQuery: '' });
  };
  const navigation = {
    go: navigate,
    selected: inline ? entry.id : null,
    permission: id => mapTo({ ...state, ...(state.operation ? { ...noFilters, mode: 'all' } : {}),
      operation: '', permission: id, group: catalog.byPermission.get(id)?.group ?? active?.id }),
    operation: id => mapTo({ ...state, operation: id }),
    list: () => mapTo({ ...state, operation: '' }),
    role: id => mapTo({ ...state, ...noTarget, who: 'role:' + id, edit: false, give: '' }),
    pages: id => mapTo({ ...state, ...noFilters, group: '', mode: 'pages', scope: id }),
  };
  const noMatches = !missing && !entry && !groups.length;
  const hasTarget = principals.includes(selection.kind);
  const hasRules = state.mode !== 'all' || Boolean(state.show);
  const clear = (state.at || state.scope || state.show || state.q || state.extra)
    && <UnstyledButton unstyled className="access-map__reset" type="button" onClick={() => change(noFilters)}>{ACTIONS.clear}</UnstyledButton>;
  const clearInResults = noMatches && !hasTarget && !hasRules;
  const count = isDefaultList(state)
    ? ACTIONS.count(catalog?.permissions.length ?? 0, groups.length - 1)
    : ACTIONS.results(groups.reduce((sum, group) => sum + group.rows.length, 0));
  return <div className="access access-map" ref={root} onKeyDown={event => movement(event, wide)}>
    {map.readers}
    {model && !blocked && <div className="access-map__mode" data-mode={model.mode}>{MODE.means[model.mode] ?? MODE.unread}</div>}
    {map.incomplete && <div className="access-map__problem" role="alert">
      {!catalog && (map.unavailable ? CATALOG_REVIEW.unavailable : CATALOG_REVIEW.partial)}{' '}
      {catalog ? ACTIONS.unknown : ACTIONS.incomplete}<UnstyledButton unstyled onClick={map.retry}>{COMMON.retry}</UnstyledButton>
    </div>}
    {!blocked && !catalog && map.pending && <p role="status">{ACTIONS.loading}</p>}
    {catalog && (listing ? <RoleControls map={map} roles={roles} change={change} switchTo={switchTo} />
      : <Controls map={map} change={change} switchTo={switchTo} wide={wide} count={count}
        hasTarget={hasTarget} hasRules={hasRules} clear={!clearInResults && clear} />)}
    {renderRole?.({ state, catalog, model: blocked ? null : model, navigate, blocked })}
    <ActionRoles roles={roles} map={map} change={change}>
      {mark => catalog && <>
      {!entry && !missing && selection.kind === 'everyone' && <ActionReview catalog={catalog} model={model} active={active} retry={map.retry} />}
      {missing && <p role="alert">{ACTIONS.missing} <UnstyledButton unstyled type="button" onClick={() => change(noDetail)}>{ACTIONS.back}</UnstyledButton></p>}
      {!missing && entry && !inline && <EntryDetail key={entry.id} entry={entry} navigation={navigation} map={map} />}
      {!missing && (!entry || wide) && groups.length > 0 && <GroupList map={map} groups={groups} active={active} wide={wide} change={change}
        navigation={navigation} renderMark={renderMark ?? mark} />}
      {noMatches && <div className="access-map__no-matches">
        <p role="status">{ACTIONS.noMatches}</p>
        {clearInResults && clear}
      </div>}
    </>}
    </ActionRoles>
  </div>;
}
