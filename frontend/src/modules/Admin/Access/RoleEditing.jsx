import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Checkbox, MultiSelect, TextInput } from '@mantine/core';
import { LoadingState } from '@/lib/ui';
import { blank, nextId, parentChoices } from '../Household/RoleEditor.jsx';
import { ACCESS_API, LIST_PATH, linkTo } from './accessLinks.js';
import { AccessProblem, EditSlot, Section } from './EntityPage.jsx';
import { EditingLock, ReviewDock, policyChange } from './ChangeReview.jsx';
import GivenTree from './GivenTree.jsx';
import { useAccessRead } from './useAccessModel.js';
import { MODEL_KEPT_MS, usePolicyEditing } from './usePolicyEditing.js';
import { LimitsField, ParentsDisagree } from './RoleLimits.jsx';
import { parentsDisagree } from './roleSelections.js';
import { blanketAt, draftOf, dropPattern, heldBy, narrowPattern, parsePattern, patternKey, patternLabel, reachable, sameHoldings, tickId, tickPath } from './rolePatterns.js';
import { HEADING, KIND } from './words.js';
import './Access.scss';

const slug = name => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const same = (a = [], b = []) => a.length === b.length && a.every(item => b.includes(item));
const limits = content => JSON.stringify(Object.keys(content ?? {}).sort().map(key => [key, content[key]]));

/** Why a custom role cannot be retired yet, or null when it can. The server refuses the same. */
export function cannotRetire(role, policy) {
  const given = (policy?.assignments ?? []).filter(row => row.roleId === role.id);
  const group = given.find(row => row.subject?.kind === 'group');
  if (group) return `The group ${group.subject.id} is given this role. Take it away under “${HEADING.madeOf}” first.`;
  if (given.length) return `This role is given to ${[...new Set(given.map(row => row.subject?.id))].join(', ')}. Take it away on that person’s page first.`;
  const child = (policy?.roles ?? []).find(row => row.parents?.includes(role.id));
  if (child) return `The role ${child.name} inherits from this one. Change its parent roles first.`;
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
  const [draft, setDraft] = useState(null);
  const { policy } = editing;
  const role = policy?.roles?.find(row => row.id === roleId) ?? null;
  const stored = useMemo(() => (role?.definition ? draftOf(role.definition) : null), [role?.definition]);
  // A draft is made from the role as it is saved. Another publish on the page (a group, a person's role) leaves that as it was,
  // so the draft stays. When the role itself is saved differently the draft no longer fits: it goes, and the page says how much went.
  const storedKey = role?.definition ? JSON.stringify(role.definition) : null;
  const was = useRef({ roleId, storedKey, stored, revision: policy?.revision });
  const [dropped, setDropped] = useState(0);
  const [kept, setKept] = useState(false);
  useEffect(() => {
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
    can: Boolean(stored && policy && !editing.lock),
    start() { setDraft(stored); setDropped(0); setKept(false); },
    leave() { setDraft(null); editing.cancel(); },
    blocked: !draft ? null : !draft.name.trim() ? 'Give the role a name.' : disagree.length ? `The parent roles disagree about ${disagree.join(' and ')}.` : null,
    review() { editing.review({ kind: 'saveRole', role: { ...draft, name: draft.name.trim() } }); },
    retire() { editing.review({ kind: 'retireRole', roleId }); },
  };
}

/** The bar a draft with changes puts at the bottom of the page, until the server's review takes its place. */
export function draftChange(state, editing, { creating = false } = {}) {
  const policy = policyChange(editing);
  if (policy.dock || !state.draft) return policy;
  if (!creating && !state.count) return policy;
  return { done: policy.done, dock: { state: 'pending', ...(creating ? { label: 'A new role' } : { count: state.count }), blocked: state.blocked,
    onReview: state.review, onCancel: creating ? state.leave : () => state.setDraft(state.stored) } };
}

/** Name and parent roles of the role being edited. Its content limits are under the picker. */
export function MadeOfFields({ draft, onChange, policy, creating = false, disabled = false }) {
  const parents = parentChoices(policy.roles ?? [], draft.id);
  return <div className="access__form access__form--role">
    <TextInput label="Name" value={draft.name} disabled={disabled} required
      description={creating ? (draft.id ? <>Its id will be <span className="access__id">{draft.id}</span>, and stays the same if the name changes later.</> : 'The id is made from the name.') : null}
      onChange={event => onChange({ ...draft, name: event.currentTarget.value })} />
    <MultiSelect label="Parent roles" description="The role also gets everything these roles give." disabled={disabled}
      data={parents.map(role => ({ value: role.id, label: role.name }))} value={draft.parents} placeholder={draft.parents.length ? undefined : 'none'}
      onChange={value => onChange({ ...draft, parents: value })} comboboxProps={{ withinPortal: true }} />
    <ParentsDisagree draft={draft} roles={policy.roles ?? []} />
  </div>;
}

const LATER = 'and whatever is added under it later';
/** What the role being edited holds: its patterns, each with the way to narrow or drop it, and how many permissions it names. */
function HoldsEditing({ draft, onChange, disabled, stuck = [] }) {
  const patterns = draft.patterns ?? [];
  return <div role="group" aria-label="Holds">
    <h3>Holds<span className="access__count">{patterns.length + (draft.direct.length ? 1 : 0)}</span></h3>
    {/* What the role names and may no longer: said once, here, with the one way out. */}
    {stuck.length > 0 && <div className="access__stuck">
      <p>{stuck.length === 1 ? 'One permission named here can' : `${stuck.length.toLocaleString()} permissions named here can`} no longer be named in a role:{' '}
        <span className="access__run">{stuck.map(id => <span key={id} className="access__id">{id}</span>)}</span></p>
      <Button size="compact-xs" variant="default" disabled={disabled} onClick={() => onChange(stuck.reduce((next, id) => tickId(next, id, false), draft))}>
        {stuck.length === 1 ? 'Remove it' : 'Remove them'}</Button>
    </div>}
    {!patterns.length && !draft.direct.length && <p className="access__none">Nothing yet. Tick an app, a row under it or one permission below.</p>}
    <ul className="access-through access-through--holds">
      {patterns.map(entry => {
        const parsed = parsePattern(entry);
        return <li key={patternKey(entry)} className="access-through__row">
          <span className="access-through__value"><span className="access__id">{patternLabel(entry)}</span></span>
          <span className="access-through__state">{parsed.blanket ? LATER : 'that one permission'}</span>
          <span className="access-through__edit">
            {parsed.blanket && !parsed.ordinary && <Checkbox size="xs" label="Reads only" disabled={disabled} checked={same(parsed.effects ?? [], ['read'])}
              aria-label={`Reads only, for ${parsed.pattern}`} onChange={event => onChange(narrowPattern(draft, entry, event.currentTarget.checked))} />}
            <Button size="compact-xs" variant="subtle" disabled={disabled} aria-label={`Stop holding ${patternLabel(entry)}`} onClick={() => onChange(dropPattern(draft, entry))}>Remove</Button>
          </span>
        </li>;
      })}
      {draft.direct.length > 0 && <li className="access-through__row">
        <span className="access-through__value">{draft.direct.length.toLocaleString()} {draft.direct.length === 1 ? 'permission' : 'permissions'} by name</span>
        <span className="access-through__state">nothing is added later</span>
      </li>}
    </ul>
  </div>;
}

/**
 * "Gives", while the role is edited: what it holds, then the tree as the
 * picker. A tick on an app or a row under it holds a pattern; a tick on a
 * permission names it.
 */
export function GivesEditing({ draft, onChange, policy, disabled = false }) {
  const { data: catalog, error, reload } = useAccessRead(`${ACCESS_API}/catalog`, 'permission list');
  const rows = catalog?.permissions;
  const pick = useMemo(() => {
    if (!rows) return null;
    const nameable = new Set(policy.roleActions ?? []);
    const reach = new Set(rows.filter(reachable).map(row => row.id));
    const held = heldBy(draft, rows);
    // What arrives through a parent role is held already, and is changed on that role.
    const from = new Map();
    for (const parent of draft.parents ?? []) {
      const summary = (policy.roles ?? []).find(role => role.id === parent);
      for (const id of [...summary?.direct ?? [], ...(summary?.inherited ?? []).map(row => row.action)]) if (!from.has(id)) from.set(id, summary.name ?? parent);
    }
    return {
      shown: new Set([...nameable, ...reach, ...held.keys(), ...from.keys()]), held, nameable, reach, disabled,
      locked: id => (from.has(id) && !held.has(id) ? `from ${from.get(id)}` : null),
      blanket: path => { const entry = blanketAt(draft, path); return entry ? patternLabel(entry) : null; },
      onPaths: (paths, on) => onChange(paths.reduce((next, path) => tickPath(next, path, on, rows), draft)),
      onId: (id, on) => onChange(tickId(draft, id, on)),
    };
  }, [rows, draft, policy, disabled]); // eslint-disable-line react-hooks/exhaustive-deps
  const stuck = draft.direct.filter(id => rows && !(policy.roleActions ?? []).includes(id));
  return <Section title={HEADING.gives}>
    <HoldsEditing draft={draft} onChange={onChange} disabled={disabled} stuck={stuck} />
    <div role="group" aria-label="Covers today">
      <h3>Covers today<span className="access__count">{pick ? pick.held.size : null}</span></h3>
      <p className="access__job">A tick holds everything under that row, and whatever is declared there later. A permission with no box is held only that way.</p>
      {error ? <AccessProblem error={error} what="The permission list" onRetry={reload} />
        : !pick ? <LoadingState label="the permission list" rows={3} />
          : <GivenTree name={`role.pick.${draft.id || 'new'}`} ids={[...pick.held.keys()]} pick={pick}
            none="No permission can be put in a role from this sign-in." />}
    </div>
    <LimitsField draft={draft} onChange={onChange} roles={policy.roles ?? []} mode={policy.mode} disabled={disabled} />
  </Section>;
}

/** `/admin/access/roles/new`: a role, made and published in one review. */
export function NewRolePage() {
  const editing = usePolicyEditing();
  const navigate = useNavigate();
  // Sent here from a branch of the permissions (`?give=<path>`): the new role starts with that pattern.
  const [params] = useSearchParams();
  const [draft, setDraft] = useState(() => { const empty = draftOf(blank('', '')); const give = params.get('give'); return give ? tickPath(empty, give, true) : empty; });
  const opening = useRef(null);
  const { policy, published } = editing;
  const madeId = published?.candidate?.role?.id ?? null;
  // The read model is kept a few seconds, so the new role's page is opened once it can answer.
  useEffect(() => {
    if (!madeId) return undefined;
    opening.current = setTimeout(() => navigate(linkTo({ kind: 'role', id: madeId })), MODEL_KEPT_MS);
    return () => clearTimeout(opening.current);
  }, [madeId]); // eslint-disable-line react-hooks/exhaustive-deps
  // The id is free in the policy on screen. One read again may have taken it, so it is made again.
  useEffect(() => { setDraft(now => (now.id && (policy?.roles ?? []).some(row => row.id === now.id) && !madeId ? { ...now, id: nextId(policy.roles, slug(now.name)) } : now)); }, [policy?.revision]); // eslint-disable-line react-hooks/exhaustive-deps
  const named = name => ({ ...draft, name, id: slug(name) ? nextId(policy?.roles ?? [], slug(name)) : '' });
  const disagree = parentsDisagree(draft, policy?.roles ?? []);
  const blocked = Boolean(editing.lock) || editing.held;
  const change = draftChange({
    draft: madeId ? null : draft, count: 1, setDraft, stored: null,
    blocked: !draft.name.trim() || !draft.id ? 'Give the role a name.' : disagree.length ? `The parent roles disagree about ${disagree.join(' and ')}.` : null,
    review: () => editing.review({ kind: 'saveRole', role: { ...draft, name: draft.name.trim() } }),
    leave: () => navigate(LIST_PATH.role),
  }, editing, { creating: true });
  const put = next => setDraft(next.name === draft.name ? next : named(next.name));
  return <div className="access access--entity">
    <div className="access__page">
      <header className="access__head access-head">
        <p className="access__kind">{KIND.role.one}</p>
        <div className="access-head__top">
          <h1 className="access__name access__name--words">New role</h1>
          <EditSlot done={change.done} />
        </div>
        <p className="access-head__summary">It gives nothing until it is given to a person, on that person’s page.</p>
      </header>
      {editing.loading ? <LoadingState label="the access policy" rows={4} /> : <>
        <EditingLock editing={editing} />
        {madeId ? <p className="access__decides">Opening <Link to={linkTo({ kind: 'role', id: madeId })}>the role’s page</Link> once the server lists it.</p>
          : policy && !editing.lock && <>
            <Section title={HEADING.madeOf}><MadeOfFields creating draft={draft} policy={policy} disabled={blocked} onChange={put} /></Section>
            <GivesEditing draft={draft} policy={policy} disabled={blocked} onChange={put} />
          </>}
        <ReviewDock change={editing.lock ? null : change.dock} />
      </>}
    </div>
  </div>;
}

