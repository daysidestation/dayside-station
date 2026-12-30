import React, { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, Routes, UNSAFE_NavigationContext, useLocation, useNavigationType } from 'react-router-dom';
import { Button, Checkbox, NativeSelect } from '@mantine/core';
import { nextId } from '../Household/RoleEditor.jsx';
import { MapVisits, RoleChanges, useAccessShell } from './accessShell.js';
import { AccessSessionContext, scopedSessionKey } from '../../Auth/useAccessSession.js';
import { PublicAuthContext } from '../../Auth/PublicAuthContext.jsx';
import { inputCount } from '../../../lib/ui/keyboardModality.js';
import { IndexRows } from './AccessLists.jsx';
import { RoleEditor } from './RolePage.jsx';
import { NewRoleEditor } from './RoleEditing.jsx';
import { useAccessEntity } from './useAccessModel.js';
import { usePolicyEditing } from './usePolicyEditing.js';
import { RoleOutline } from './GivenTree.jsx';
import { reachable } from './rolePatterns.js';
import { buildPermissionTree, permissionBranch } from './treeShapes.js';
import { AdminNavigationType } from '../../Auth/heldRoute.jsx';
import { isActionsPath } from './accessLinks.js';
import { mapTo, readMapLocation } from './actionMapLinks.js';
import { ACTIONS, COMMON, TREE } from './words.js';

// Creation links with different seed patterns open distinct drafts.
const draftKey = state => state.who === 'new' ? state.give : state.who;

function sameRole(before, after) {
  if (!isActionsPath(after.pathname)) return false;
  const from = readMapLocation(before);
  const to = readMapLocation(after);
  return from.who === to.who && draftKey(from) === draftKey(to)
    && (!to.give || to.give === from.give);
}

// A scoped pathname check unmounts all of Admin. Only its router survives.
// Carry the bounded visit coordinates across that gap for one verified viewer.
const detachedVisits = new WeakMap();

function useMapVisits(navigator, key, held) {
  const session = useContext(AccessSessionContext);
  const auth = useContext(PublicAuthContext)?.data;
  const viewer = auth?.sessionMode === 'scoped' && session?.state === 'signed-in'
    && session.householdId && auth.householdId === session.householdId && session.accountId && session.personId && session.sessionId
    ? scopedSessionKey(session) : null;
  const entries = useMemo(() => {
    const saved = detachedVisits.get(navigator);
    return viewer && saved?.viewer === viewer ? saved.entries : new Map();
  }, [navigator, viewer]);
  useLayoutEffect(() => {
    detachedVisits.delete(navigator);
    if (!viewer) return;
    return () => {
      detachedVisits.set(navigator, { viewer, entries, inputs: inputCount() });
    };
  }, [navigator, viewer, entries]);
  // In a persistent frame the session check makes the old page inert.
  // Remember its exact focus origin only for this move and this visit owner.
  const checking = useRef(null);
  useLayoutEffect(() => {
    checking.current = held ? { entries, origin: document.activeElement, inputs: inputCount() } : null;
  }, [entries, held]);
  // Count input from the start of the check, or from the navigation itself
  // when Admin stays mounted. Keys used in Explorer before Back don't count.
  return useMemo(() => {
    const saved = detachedVisits.get(navigator);
    const check = checking.current?.entries === entries ? checking.current : null;
    return { current: entries, origin: check?.origin, inputs: saved?.entries === entries ? saved.inputs : check?.inputs ?? inputCount() };
  }, [entries, navigator, key]);
}

/**
 * The Admin router keeps the last checked location while sign-in is pending.
 * Hold that same location during a Back or Forward decision too. A cancelled
 * POP must restore the original history entry, including its key and scroll.
 */
export function RoleRoutes({ route, children }) {
  const location = useLocation();
  const type = useNavigationType();
  const next = route ?? { location, type };
  const navigation = useContext(UNSAFE_NavigationContext);
  const { navigator } = navigation;
  const changes = useRef(null);
  const index = navigator.index ?? window.history.state?.idx;
  const [shown, setShown] = useState({ ...next, index });
  const held = changes.current && !sameRole(shown.location, next.location);
  const current = held ? shown : next;
  const visits = useMapVisits(navigator, current.location.key, next.held);
  useLayoutEffect(() => {
    // The gate may still hold the rejected address when history.go restores
    // the original entry. Wait for the checked route to catch up with history.
    if (next.held || next.location.key !== location.key) return;
    if (shown.location === next.location || shown.location.key === next.location.key) return;
    if (held && !window.confirm(ACTIONS.leaveRole)) {
      const delta = shown.index - index;
      if (delta) navigator.go(delta);
      else navigator.replace(shown.location, shown.location.state);
      return;
    }
    setShown({ ...next, index });
  }, [held, index, location.key, navigator, next.held, next.location, next.type, shown]);

  // A push or replace can be stopped before it touches browser history.
  const guarded = useMemo(() => {
    const check = (method, to, ...args) => {
      const draft = changes.current;
      if (draft && !sameRole(draft, to)) {
        if (!window.confirm(ACTIONS.leaveRole)) return;
        changes.current = null;
      }
      navigator[method](to, ...args);
    };
    return { ...navigation, navigator: {
      ...navigator,
      push: (...args) => check('push', ...args),
      replace: (...args) => check('replace', ...args),
    } };
  }, [navigation, navigator]);
  return <RoleChanges.Provider value={changes}>
    <UNSAFE_NavigationContext.Provider value={guarded}>
      <AdminNavigationType.Provider value={current.type}>
        <MapVisits.Provider value={visits}>
          <Routes location={current.location}>{children}</Routes>
        </MapVisits.Provider>
      </AdminNavigationType.Provider>
    </UNSAFE_NavigationContext.Provider>
  </RoleChanges.Provider>;
}


// The policy expands patterns in direct and supplies every parent's actions
// in inherited. Only IDs in the current permission tree count as actions.
function savedActions(role, declared) {
  if (!Array.isArray(role.direct) || !Array.isArray(role.inherited)) return null;
  const ids = [...role.direct, ...role.inherited.map(entry => entry?.action)];
  if (ids.some(id => typeof id !== 'string' || !id)) return null;
  return new Set(ids.filter(id => declared.has(id)));
}

// The picker and the table must agree on the roster before either sorts it.
function roleRoster(model) {
  const rows = model?.index?.roles;
  if (!Array.isArray(rows) || rows.length !== model.counts?.roles
    || rows.some(row => typeof row?.id !== 'string' || !row.id.trim())
    || new Set(rows.map(row => row.id)).size !== rows.length) return null;
  return rows;
}

/** One policy supplies the names, the list and the editor. A stale policy
 * cannot fill a gap in a new summary, even while a retry is outstanding. */
export function useActionRoles(map) {
  const { state, selection, model, blocked, catalog } = map;
  const { lock, openings, saves, reloadModel, summary } = useAccessShell();
  const requested = ['roles', 'role', 'new'].includes(selection.kind) || Boolean(state.at && state.mode === 'all');
  const checking = lock?.reason === 'checking';
  const enabled = requested && (!lock || checking) && !summary?.error;
  const revision = model?.policyRevision;
  const [attempt, setAttempt] = useState(0);
  const round = [saves, openings, attempt].join('/');
  const [checked, setChecked] = useState(null);
  const [refused, setRefused] = useState(null);
  const projection = { generation: round, follows: false, reopens: false, paused: !enabled };
  const editing = usePolicyEditing({ enabled, projection });
  // A 403 in a role's history, warnings or catalog can reopen the frame
  // automatically. Do not remount the denied reader until an explicit retry.
  useEffect(() => {
    if (checking && selection.kind === 'role' && !editing.busy && !editing.failure) setRefused(round);
  }, [checking, selection.kind, editing.busy, editing.failure, round]);
  const mismatch = enabled && model && editing.policy && editing.policy.revision !== revision;
  useEffect(() => {
    if (!mismatch || checked === round) return;
    setChecked(round);
    if (editing.policy.revision > revision) reloadModel();
    else editing.reload();
  }, [mismatch, checked, round]); // eslint-disable-line react-hooks/exhaustive-deps
  const policy = enabled && catalog && !blocked && !lock && model && !mismatch && !editing.error && refused !== round ? editing.policy : null;
  const names = useMemo(() => new Map(policy?.roles?.map(row => [row.id, row.name])), [policy]);
  const canCreate = !editing.lock && policy?.catalogAvailable !== false && Array.isArray(policy?.roles);
  const editable = useMemo(() => new Set(canCreate ? policy.roles.filter(row => row.canChange === true && row.definition).map(row => row.id) : []), [policy, canCreate]);
  const actions = useMemo(() => new Map(policy?.roles?.map(role => [role.id, savedActions(role, catalog.byPermission)])), [policy, catalog]);
  const counts = useMemo(() => new Map([...actions].map(([id, ids]) => [id, ids?.size ?? null])), [actions]);
  const retry = () => {
    setAttempt(value => value + 1);
    reloadModel();
  };
  return { editing: { ...editing, policy }, nameOf: id => names.get(id), counts, actions, canCreate, editable, roster: roleRoster(model), retry, round, enabled,
    unavailable: enabled && Boolean(editing.error || refused === round || (checked === round && (mismatch || editing.loading))) };
}

function RolesList({ map, roles }) {
  const { state, nameOf } = map;
  const rows = roles.roster.map(row => ({
    ...row, name: nameOf('role', row.id),
    facts: {
      builtIn: row.builtIn, people: row.peopleCount, screens: row.screenCount,
      canChange: !roles.editing.lock && roles.editable.has(row.id),
      unused: row.peopleCount === 0 && row.screenCount === 0, patterns: row.patternCount,
      actions: roles.counts.get(row.id), gives: roles.counts.get(row.id),
    },
  }));
  const toRole = (id, edit = false) => mapTo({ ...state, who: 'role:' + id, edit });
  return <div className="access access--list access--index">
    <IndexRows kind="role" actionRoles rows={rows} words={state.roleQuery.toLowerCase().split(/\s+/).filter(Boolean)}
      href={({ id }) => toRole(id)} editHref={id => toRole(id, true)} />
  </div>;
}

function GiveBranch({ map, roles }) {
  const { state, catalog } = map;
  const branch = useMemo(() => {
    if (!catalog || !state.at || state.mode !== 'all') return null;
    return permissionBranch(buildPermissionTree(catalog), state.at);
  }, [catalog, state.at, state.mode]);
  const [chosen, setChosen] = useState('');
  if (!branch || !roles.canCreate) return null;
  const { path, leaves } = branch;
  if (!path) return <p>{TREE.giveParts}</p>;
  if (!leaves.some(reachable)) return <p>{TREE.giveNone}</p>;
  const custom = roles.editing.policy.roles.filter(role => roles.editable.has(role.id));
  const id = custom.find(role => role.id === chosen)?.id ?? custom[0]?.id;
  const to = who => mapTo({ ...state, give: path, who, edit: false });
  return <div className="access-give">
    <p>{TREE.giveJob(path)}</p>
    {id && <>
      <NativeSelect aria-label={TREE.giveRole} value={id} data={custom.map(row => ({ value: row.id, label: row.name ?? row.id }))}
        onChange={event => setChosen(event.currentTarget.value)} />
      <Link to={to('role:' + id)}>{TREE.giveOpen}</Link>
    </>}
    <Link to={to('new')}>{TREE.giveNew}</Link>
  </div>;
}

function mark(pick, permission) {
  const id = permission.id;
  const held = pick.held.get(id);
  const inherited = pick.locked(id);
  if (!pick.nameable.has(id) && !held && !inherited) return null;
  return <Checkbox className="access-map__tick" aria-label={permission.label ?? id}
    checked={Boolean(held || inherited)} disabled={pick.disabled || Boolean(inherited || (held?.by && !held.named))}
    onChange={() => pick.onId(id, !held?.named)} />;
}

export function ActionRoles({ map, roles, change, children }) {
  const { state, selection, catalog, model } = map;
  const { editing, enabled, round, unavailable, retry } = roles;
  const { kind, id } = selection;
  const [copy, setCopy] = useState(null);
  const resource = useAccessEntity('role', kind === 'role' && enabled && model && editing.policy ? id : null, {
    generation: [round, id, model?.policyRevision].join('/'), paused: !enabled, follows: false, reopens: false,
  });
  const ready = Boolean(editing.policy && enabled && catalog);
  const canCreate = ready && roles.canCreate;
  const role = resource.data && { ...resource.data, name: map.nameOf('role', id) ?? id };
  const renderRows = pick => children(pick ? ({ permission }) => mark(pick, permission) : null);
  const duplicate = draft => {
    const { parents, direct, patterns, content } = draft;
    setCopy({ id: nextId(editing.policy.roles, draft.id + '-copy'), name: ACTIONS.copy(draft.name), parents, direct, patterns,
      ...(content ? { content } : {}) });
    change({ who: 'new', give: '', edit: false });
  };
  useEffect(() => {
    if (kind !== 'new') setCopy(null);
    editing.cancel();
    if (editing.published?.candidate?.role?.id !== id) editing.dismiss();
  }, [state.who]); // eslint-disable-line react-hooks/exhaustive-deps
  const missingList = kind === 'roles' && ready && !roles.roster;
  const problem = unavailable || (enabled && kind === 'role' && (resource.error || (resource.data && resource.data.id !== id)));
  const outline = { data: catalog, error: null, reload: map.retry, round, counts: roles.counts, actions: roles.actions.get(id),
    definitions: roles.actions, roster: roles.roster, policy: editing.policy, editable: roles.editable, nameOf: map.nameOf,
    permissionLink: permission => mapTo({ ...state, permission, operation: '', mode: 'all', q: '', scope: '', at: '' }) };
  return <RoleOutline.Provider value={outline}>
    {problem && <p role="alert">{ACTIONS.incomplete} <Button size="xs" onClick={retry}>{COMMON.retry}</Button></p>}
    {missingList && <p role="alert">{ACTIONS.roleUnknown} <Button size="xs" onClick={retry}>{COMMON.retry}</Button></p>}
    {kind === 'roles' && ready && !missingList && <RolesList map={map} roles={roles} />}
    {kind === 'role' && <RoleEditor key={id} id={id} editing={editing} resource={{ ...resource, data: role }}
      ready={ready && Boolean(resource.data?.id === id)} onDuplicate={duplicate} renderRows={renderRows} />}
    {kind === 'new' && ready && !canCreate && <p role="status">{editing.lock?.text ?? ACTIONS.roleUnknown}</p>}
    {kind === 'new' && <NewRoleEditor key={draftKey(state)} editing={editing} copy={copy} ready={canCreate} renderRows={renderRows}
      onReturn={() => change({ who: 'roles', give: '' })} />}
    {!['role', 'new'].includes(kind) && <>
      <GiveBranch map={map} roles={roles} />
      {kind !== 'roles' && children(null)}
    </>}
  </RoleOutline.Provider>;
}
