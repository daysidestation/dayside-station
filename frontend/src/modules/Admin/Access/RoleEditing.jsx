import { FormShape, ListShape } from '../../../lib/ui/LoadingLayouts.jsx';
import React, { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useRoleGuard, useTyped } from './accessShell.js';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Checkbox, MultiSelect, TextInput } from '@mantine/core';
import { LoadingState } from '@/lib/ui';
import { accessActionScopes, isHouseholdPermission } from '@shared-contracts/access.mjs';
import { blank, nextId, parentChoices } from '../Household/RoleEditor.jsx';
import { ACCESS_API, LIST_PATH, linkTo } from './accessLinks.js';
import { AccessProblem, EditSlot, Section } from './EntityPage.jsx';
import { EditingLock, ReviewDock, policyChange } from './ChangeReview.jsx';
import GivenTree, { addPath, inheritedPath, inheritedPatterns, patternFuture, RoleOutline, Sources } from './GivenTree.jsx';
import { useAccessRead } from './useAccessModel.js';
import { usePolicyEditing } from './usePolicyEditing.js';
import { LimitsField, ParentsDisagree } from './RoleLimits.jsx';
import { parentsDisagree } from './roleSelections.js';
import { blanketAt, callerKindsOf, draftOf, dropPattern, heldBy, narrowPattern, parsePattern, patternKey, patternLabel, reachable, sameHoldings, tickId, tickPath } from './rolePatterns.js';
import { ACTIONS, COMMON, HEADING, KIND, LOG_NAME, ROLE_EDIT, capital } from './words.js';
import './Access.scss';

export function givePath(value) {
  const path = value?.replace(/\.\*$/, '');
  return path && /^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*$/.test(path) ? path : '';
}

const slug = name => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const same = (a = [], b = []) => a.length === b.length && a.every(item => b.includes(item));
const limits = content => JSON.stringify(Object.keys(content ?? {}).sort().map(key => [key, content[key]]));

/** Why a custom role cannot be retired yet, or null when it can. The server refuses the same. */
export function cannotRetire(role, policy) {
  const given = (policy?.assignments ?? []).filter(row => row.roleId === role.id);
  const group = given.find(row => row.subject?.kind === 'group');
  if (group) return ROLE_EDIT.retireGroup(group.subject.id);
  // The people are named by the page, each a link to where the role is taken away.
  if (given.length) return { people: [...new Set(given.map(row => row.subject?.id))] };
  const child = (policy?.roles ?? []).find(row => row.parents?.includes(role.id));
  if (child) return ROLE_EDIT.retireChild(child.name);
  return null;
}

/** How many things differ between the role as stored and as it stands in the editor. */
export function changesIn(draft, stored) {
  if (!draft || !stored) return 0;
  const keys = new Set((stored.patterns ?? []).map(patternKey));
  const now = new Set((draft.patterns ?? []).map(patternKey));
  return Number(draft.name.trim() !== stored.name) + Number(!same(draft.parents, stored.parents)) + Number(limits(draft.content) !== limits(stored.content))
    + [...now].filter(key => !keys.has(key)).length + [...keys].filter(key => !now.has(key)).length
    + draft.direct.filter(id => !stored.direct.includes(id)).length + stored.direct.filter(id => !draft.direct.includes(id)).length;
}

/**
 * A role being edited: the draft, and the one review it ends in. The form is
 * for the policy it was opened on. A publish, or a policy read again after
 * somebody else changed it, closes it: sending the old role whole would undo
 * what changed in between.
 */
export function useRoleDraft(editing, roleId) {
  const outline = useContext(RoleOutline);
  const [draft, setDraft] = useState(null);
  const { policy } = editing;
  const role = policy?.roles?.find(row => row.id === roleId) ?? null;
  const saved = useMemo(() => (role?.definition ? draftOf(role.definition) : null), [role?.definition]);
  // A draft is made from the role as it is saved. Another publish on the page (a group, a person's role) leaves that as it was,
  // so the draft stays. When the role itself is saved differently the draft no longer fits: it goes, and the page says how much went.
  const storedKey = role?.definition ? JSON.stringify(role.definition) : null;
  const was = useRef({ roleId, storedKey, stored: saved, revision: policy?.revision });
  const stored = policy ? saved : was.current.roleId === roleId ? was.current.stored : null;
  const [dropped, setDropped] = useState(0);
  const [kept, setKept] = useState(false);
  useEffect(() => {
    if (!policy) return;
    const before = was.current;
    was.current = { roleId, storedKey, stored, revision: policy?.revision };
    if (before.roleId !== roleId) { setDraft(null); setDropped(0); setKept(false); return; }
    if (before.storedKey === storedKey) {
      if (before.revision != null && before.revision !== policy?.revision && changesIn(draft, stored) > 0) setKept(true);
      return;
    }
    const mine = ['saveRole', 'retireRole'].includes(editing.published?.candidate?.kind);
    const lost = before.storedKey && !mine ? changesIn(draft, before.stored) : 0;
    setDraft(null);
    setKept(false);
    setDropped(lost);
  }, [policy?.revision, roleId, storedKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const count = changesIn(draft, stored);
  const disagree = draft ? parentsDisagree(draft, policy?.roles ?? []) : [];
  const stuck = role?.definition ? cannotRetire(role, policy) : null;
  return {
    draft, setDraft, role, stored, count, stuck, dropped, kept,
    can: Boolean(stored && policy && !editing.lock && (!outline || outline.editable.has(roleId))),
    start() { setDraft(stored); setDropped(0); setKept(false); },
    leave() { setDraft(null); editing.cancel(); },
    blocked: !draft ? null : !draft.name.trim() ? ROLE_EDIT.needsName : disagree.length ? ROLE_EDIT.disagreeShort(disagree) : null,
    review() { editing.review({ kind: 'saveRole', role: { ...draft, name: draft.name.trim() } }); },
    retire() { editing.review({ kind: 'retireRole', roleId }); },
  };
}

/** The bar a draft with changes puts at the bottom of the page, until the server's review takes its place. */
export function draftChange(state, editing, { creating = false } = {}) {
  const policy = policyChange(editing);
  if (policy.dock || !state.draft) return policy;
  if (!creating && !state.count) return policy;
  return { done: policy.done, dock: { state: 'pending', ...(creating ? { label: ROLE_EDIT.aNewRole } : { count: state.count }), blocked: state.blocked,
    onReview: state.review, onCancel: creating ? state.leave : () => state.setDraft(state.stored) } };
}

/** Name and parent roles of the role being edited. Its content limits are under the picker. */
export function MadeOfFields({ draft, onChange, policy, creating = false, disabled = false }) {
  const parents = parentChoices(policy.roles ?? [], draft.id);
  return <div className="access__form access__form--role">
    <TextInput label={ROLE_EDIT.name} value={draft.name} disabled={disabled} required
      description={creating ? (draft.id ? <>{ROLE_EDIT.idWillBe} <span className="access__id">{draft.id}</span>{ROLE_EDIT.idStays}</> : ROLE_EDIT.idFromName) : null}
      onChange={event => onChange({ ...draft, name: event.currentTarget.value })} />
    <MultiSelect label={ROLE_EDIT.parents} description={ROLE_EDIT.parentsJob} disabled={disabled} readOnly={disabled}
      data={parents.map(role => ({ value: role.id, label: role.name }))} value={draft.parents} placeholder={draft.parents.length ? undefined : COMMON.none}
      onChange={value => onChange({ ...draft, parents: value })} comboboxProps={{ withinPortal: true }} />
    <ParentsDisagree draft={draft} roles={policy.roles ?? []} />
  </div>;
}

/** What the role being edited holds: its patterns, each with the way to narrow or drop it, and how many permissions it names. */
function HoldsEditing({ draft, onChange, disabled, stuck = [] }) {
  const outline = useContext(RoleOutline);
  const patterns = draft.patterns ?? [];
  const future = outline ? inheritedPatterns(outline.policy, draft.parents ?? [], true) : [];
  if (outline && !patterns.length && !draft.direct.length && !future.length) return null;
  return <div role="group" aria-label={ROLE_EDIT.holds}>
    <h3>{ROLE_EDIT.holds}</h3>
    {/* What the role names and may no longer: said once, here, with the one way out. */}
    {stuck.length > 0 && <div className="access__stuck">
      <p>{ROLE_EDIT.stuck(stuck.length)}{' '}
        <span className="access__run">{stuck.map(id => <span key={id} className="access__id">{id}</span>)}</span></p>
      <Button size="compact-xs" variant="default" disabled={disabled} onClick={() => onChange(stuck.reduce((next, id) => tickId(next, id, false), draft))}>
        {ROLE_EDIT.removeStuck(stuck.length)}</Button>
    </div>}
    {!patterns.length && !draft.direct.length && !future.length && <p className="access__none">{ROLE_EDIT.nothingYet}</p>}
    <ul className="access-through access-through--holds">
      {patterns.map(entry => {
        const parsed = parsePattern(entry);
        return <li key={patternKey(entry)} className="access-through__row">
          <span className="access-through__value"><span className="access__id">{patternLabel(entry)}</span></span>
          <span className="access-through__state">{parsed.blanket ? patternFuture(parsed) : ROLE_EDIT.onePermission}</span>
          <span className="access-through__edit">
            {parsed.blanket && !parsed.ordinary && <Checkbox size="xs" label={ROLE_EDIT.readsOnly} disabled={disabled} checked={same(parsed.effects ?? [], ['read'])}
              aria-label={ROLE_EDIT.readsOnlyFor(parsed.pattern)} onChange={event => onChange(narrowPattern(draft, entry, event.currentTarget.checked))} />}
            <Button size="compact-xs" variant="subtle" disabled={disabled} aria-label={ROLE_EDIT.stopHolding(patternLabel(entry))} onClick={() => onChange(dropPattern(draft, entry))}>{COMMON.remove}</Button>
          </span>
        </li>;
      })}
      {future.map(entry => <li key={JSON.stringify([entry.from, entry.label])} className="access-through__row">
        <span className="access-through__value"><span className="access__id">{entry.label}</span></span>
        <span className="access-through__state">{patternFuture(entry)}</span>
        <span className="access-through__edit"><Sources paths={entry.paths} /></span>
      </li>)}
      {draft.direct.length > 0 && <li className="access-through__row">
        <span className="access-through__value">{outline ? ACTIONS.byName : ROLE_EDIT.byName(draft.direct.length)}</span>
        <span className="access-through__state">{ROLE_EDIT.nothingLater}</span>
      </li>}
    </ul>
  </div>;
}

const hasMembership = row => accessActionScopes.includes(row?.scope) && Array.isArray(row.effects)
  && new Set(row.effects).size === row.effects.length
  && row.effects.every(effect => typeof effect === 'string' && effect.length > 0);

function completeRoleCatalog(declared, catalog, policy, draft, rows) {
  const ids = new Set(rows.map(row => row.id));
  if (ids.size !== rows.length || !rows.every(row => {
    const entry = declared.get(row.id);
    return entry && hasMembership(row) && isHouseholdPermission(row) && callerKindsOf(row)
      && entry.scope === row.scope && (entry.effects === undefined || (hasMembership(entry) && same(entry.effects, row.effects)));
  })) return false;

  // Older services give no independent count. Only a known exclusion can explain an omission.
  if (!Object.hasOwn(policy, 'roleCatalogSize') && !Object.hasOwn(policy, 'roleCatalogVersion')
    && !Object.hasOwn(catalog, 'roleCatalogVersion')) {
    return [...declared.values()].every(row => ids.has(row.id) || (hasMembership(row) && !isHouseholdPermission(row)));
  }

  // Equal sizes alone cannot identify the same installation. Require both reads to agree.
  const version = policy.roleCatalogVersion;
  return typeof version === 'string' && version.trim() !== '' && version === catalog.roleCatalogVersion
    && policy.roleCatalogSize === rows.length && rows.every(row => row.callerKinds !== undefined)
    && [...declared.values()].every(hasMembership)
    && Array.isArray(policy.roleActions) && policy.roleActions.every(id => ids.has(id))
    && draft.direct.every(id => ids.has(id))
    && Array.isArray(policy.roles) && policy.roles.every(role =>
      Array.isArray(role?.direct) && role.direct.every(id => ids.has(id))
      && Array.isArray(role.inherited) && role.inherited.every(row => ids.has(row?.action)));
}

/**
 * "Gives", while the role is edited: what it holds, then the tree as the
 * picker. A tick on an app or a row under it holds a pattern; a tick on a
 * permission names it.
 */
export function useRolePick({ draft, onChange, policy, disabled = false }) {
  const outline = useContext(RoleOutline);
  const { data: catalog, error, reload } = useAccessRead(draft && policy ? `${ACCESS_API}/catalog` : null, LOG_NAME.catalog,
    { generation: outline?.round, follows: false, reopens: false });
  const rows = catalog?.permissions;
  const pick = useMemo(() => {
    if (!Array.isArray(rows) || !draft || !policy) return null;
    const declared = outline?.data?.byPermission;
    const listed = rows.filter(row => typeof row?.id === 'string' && row.id.trim() && hasMembership(row))
      .map(row => ({ ...row, conditions: declared?.get(row.id)?.conditions ?? row.conditions }));
    const current = declared && listed.length === rows.length && completeRoleCatalog(declared, catalog, policy, draft, listed);
    const nameable = new Set(policy.roleActions ?? []);
    const reach = new Set(listed.filter(reachable).map(row => row.id));
    const held = heldBy(draft, listed);
    // What arrives through a parent role is held already, and is changed on that role.
    const from = new Map();
    const paths = new Map();
    let complete = current;
    for (const parent of draft.parents ?? []) {
      const summary = (policy.roles ?? []).find(role => role.id === parent);
      if (!Array.isArray(summary?.direct) || !Array.isArray(summary?.inherited)) {
        complete = false;
        continue;
      }
      // Membership grants belong to the built-in itself. Only the server's
      // separate projection can say what that role gives a custom child.
      const builtIn = ['admin', 'owner', 'member'].includes(parent);
      const direct = builtIn ? summary.asParent : summary.direct;
      if (builtIn && (!current || !Array.isArray(direct) || new Set(direct).size !== direct.length
        || summary.inherited.length || ![...direct].every(id => summary.direct.includes(id) && reach.has(id)))) {
        complete = false;
        continue;
      }
      for (const id of [...direct, ...summary.inherited.map(row => row?.action)]) if (!from.has(id)) from.set(id, summary.name ?? parent);
      if (outline) {
        for (const id of direct) addPath(paths, id, [parent]);
        for (const entry of summary.inherited) {
          const path = inheritedPath(summary, entry);
          addPath(paths, entry?.action, [parent, ...(path ?? [])], !path);
        }
      }
    }
    const actions = complete
      ? [...declared.keys()].filter(id => held.has(id) || from.has(id)).length : null;
    return {
      shown: new Set([...nameable, ...reach, ...held.keys(), ...from.keys()]), held, nameable, reach, disabled, actions, paths,
      locked: id => (from.has(id) && !held.has(id) ? ROLE_EDIT.fromRole(from.get(id)) : null),
      blanket: path => {
        const entry = blanketAt(draft, path);
        return entry ? { label: patternLabel(entry), narrowed: patternFuture(parsePattern(entry)) === ACTIONS.matchingLater } : null;
      },
      onPaths: (paths, on) => onChange(paths.reduce((next, path) => tickPath(next, path, on, listed), draft)),
      onId: (id, on) => onChange(tickId(draft, id, on)),
    };
  }, [catalog, rows, draft, policy, disabled, outline?.data]); // eslint-disable-line react-hooks/exhaustive-deps
  return { rows, pick, error, reload };
}

export function GivesEditing({ draft, onChange, policy, disabled = false, picker }) {
  const outline = useContext(RoleOutline);
  const own = useRolePick({ draft: picker ? null : draft, onChange, policy, disabled });
  const { rows, pick, error, reload } = picker ?? own;
  const stuck = draft.direct.filter(id => rows && !(policy.roleActions ?? []).includes(id));
  const title = outline ? ACTIONS.gives(pick?.actions, outline.data.byPermission.size) : HEADING.gives;
  return <Section title={title}>
    <HoldsEditing draft={draft} onChange={onChange} disabled={disabled} stuck={stuck} />
    <div role="group" aria-label={outline ? title : ROLE_EDIT.coversToday}>
      {!outline && <h3>{ROLE_EDIT.coversToday}<span className="access__count">{pick ? pick.held.size : null}</span></h3>}
      <p className="access__job">{outline ? ACTIONS.pickerJob : ROLE_EDIT.coversJob}</p>
      {error && <AccessProblem error={error} what={capital(COMMON.thing.catalog)} onRetry={reload} />}
      {!error && !pick && <LoadingState componentId="GivesEditing" regionId="list"
        placeholder={GivesEditingListShape} label={COMMON.thing.catalog} />}
      {!error && pick && <GivenTree name={`role.pick.${draft.id || 'new'}`} ids={[...pick.held.keys()]} pick={pick}
        none={ROLE_EDIT.nonePickable} />}
    </div>
    <LimitsField draft={draft} onChange={onChange} roles={policy.roles ?? []} mode={policy.mode} disabled={disabled} />
  </Section>;
}

// A refusal hides the saved policy and its names. Show only this editor's own text.
export function LockedRoleDraft({ name, editing }) {
  return <div className="access__form access__form--role">
    {name && <TextInput label={ROLE_EDIT.name} value={name} disabled />}
    <ReviewDock change={editing.failure ? policyChange(editing).dock : { state: 'pending', label: ROLE_EDIT.aNewRole, blocked: COMMON.refused }} />
  </div>;
}

/** `/admin/access/roles/new`: a role, made and published in one review. */
export function NewRolePage() {
  const editing = usePolicyEditing();
  return <NewRoleEditor editing={editing} />;
}

export function NewRoleEditor({ editing, copy, ready = true, renderRows, onReturn }) {
  const navigate = useNavigate();
  // Sent here from a branch of the permissions (`?give=<path>`): the new role starts with that pattern.
  const [params] = useSearchParams();
  const [draft, setDraft] = useState(() => { const empty = copy ?? draftOf(blank('', '')); const give = givePath(params.get('give')); return give ? tickPath(empty, give, true) : empty; });
  const { policy, published } = editing;
  // A receipt that was there before belongs to the change made before this one.
  const earlier = useRef(published);
  const madeId = (published !== earlier.current && published?.candidate?.role?.id) || null;
  const first = useRef(draft);
  const dirty = Boolean((copy || draft !== first.current || draft.patterns.length) && !madeId);
  useTyped(dirty);
  useRoleGuard(dirty);
  // The server lists the new role as soon as it is saved, so its page opens at once.
  useEffect(() => { if (madeId) navigate(linkTo({ kind: 'role', id: madeId })); }, [madeId]); // eslint-disable-line react-hooks/exhaustive-deps
  // The id is free in the policy on screen. One read again may have taken it, so it is made again.
  useEffect(() => { setDraft(now => (now.id && (policy?.roles ?? []).some(row => row.id === now.id) && !madeId ? { ...now, id: nextId(policy.roles, slug(now.name)) } : now)); }, [policy?.revision]); // eslint-disable-line react-hooks/exhaustive-deps
  const named = name => ({ ...draft, name, id: slug(name) ? nextId(policy?.roles ?? [], slug(name)) : '' });
  const disagree = parentsDisagree(draft, policy?.roles ?? []);
  const blocked = Boolean(editing.lock) || editing.held;
  const change = draftChange({
    draft: madeId ? null : draft, count: 1, setDraft, stored: null,
    blocked: !draft.name.trim() || !draft.id ? ROLE_EDIT.needsName : disagree.length ? ROLE_EDIT.disagreeShort(disagree) : null,
    review: () => editing.review({ kind: 'saveRole', role: { ...draft, name: draft.name.trim() } }),
    leave: () => { if (onReturn) onReturn(); else navigate(LIST_PATH.role); },
  }, editing, { creating: true });
  const put = next => setDraft(next.name === draft.name ? next : named(next.name));
  const picker = useRolePick({ draft: ready && !madeId ? draft : null, onChange: put, policy, disabled: blocked });
  if (!ready) return <>
    {dirty && (editing.lock || editing.failure) && <LockedRoleDraft name={draft.name} editing={editing} />}
    {renderRows?.(null)}
  </>;
  return <><div className="access access--entity">
    <div className="access__page">
      <header className="access__head access-head">
        {!renderRows && <p className="access__kind">{KIND.role.one}</p>}
        <div className="access-head__top">
          <h1 className="access__name access__name--words">{ROLE_EDIT.newRole}</h1>
          <EditSlot done={change.done} />
        </div>
        <p className="access-head__summary">{ROLE_EDIT.newJob}</p>
      </header>
      {editing.loading ? <LoadingState componentId="NewRoleEditor" regionId="form"
        placeholder={NewRoleEditorFormShape} label={COMMON.thing.policy} /> : <>
        <EditingLock editing={editing} />
        {!madeId && policy && (!editing.lock || editing.lock.kept) && <>
          <Section title={HEADING.madeOf}><MadeOfFields creating draft={draft} policy={policy} disabled={blocked} onChange={put} /></Section>
          <GivesEditing draft={draft} policy={policy} disabled={blocked} onChange={put} picker={picker} />
        </>}
        <ReviewDock change={editing.lock && !editing.lock.kept ? null : change.dock} />
      </>}
    </div>
  </div>
    {renderRows?.(picker.pick)}
  </>;
}

function GivesEditingListShape() {
  return <ListShape count={5} icon="check" trailing />;
}

function NewRoleEditorFormShape() {
  return <FormShape count={4} />;
}
