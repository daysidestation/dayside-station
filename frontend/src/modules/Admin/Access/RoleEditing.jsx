import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, Checkbox, MultiSelect, TextInput } from '@mantine/core';
import { LoadingState } from '@/lib/ui';
import { blank, nextId, parentChoices } from '../Household/RoleEditor.jsx';
import { useBreadcrumbLabel } from '../shared/breadcrumbLabels.jsx';
import { ACCESS_API, ACCESS_HOME, linkTo } from './accessLinks.js';
import { AccessProblem, EntityLink, PagedRows, policyNote } from './EntityPage.jsx';
import ChangeReview, { EditingLock } from './ChangeReview.jsx';
import { useAccessModel, useAccessRead } from './useAccessModel.js';
import { MODEL_KEPT_MS, usePolicyEditing } from './usePolicyEditing.js';
import { LimitsField, SelectionsField } from './RoleLimits.jsx';
import { parentsDisagree, selectionKey } from './roleSelections.js';
import './Access.scss';

const slug = name => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);

/** Why a custom role cannot be retired yet, or null when it can. The server refuses the same. */
export function cannotRetire(role, policy) {
  const given = (policy?.assignments ?? []).filter(row => row.roleId === role.id);
  const group = given.find(row => row.subject?.kind === 'group');
  if (group) return `The group ${group.subject.id} is given this role. Take it away under “Given to groups” on this page first.`;
  if (given.length) return `This role is given to ${[...new Set(given.map(row => row.subject?.id))].join(', ')}. Take it away on that person’s page first.`;
  const child = (policy?.roles ?? []).find(row => row.parents?.includes(role.id));
  if (child) return `The role ${child.name} inherits from this one. Change its parent roles first.`;
  return null;
}

/**
 * The permissions a role may name, a page at a time, each with a tick. The
 * ones the role named when the form opened stay at the top, so ticking does
 * not move a row from under the pointer.
 */
function PermissionPicker({ permissions, selected, disabled, onChange }) {
  const first = useRef(new Set(selected));
  const rows = [...permissions].sort((a, b) => Number(first.current.has(b.id)) - Number(first.current.has(a.id)) || a.id.localeCompare(b.id));
  const toggle = id => onChange(selected.includes(id) ? selected.filter(action => action !== id) : [...selected, id]);
  return <div className="access__picker">
    <PagedRows rows={rows} label="permissions" none={disabled ? 'The permissions a role may name are listed when the policy can be changed.' : 'No permission can be put in a custom role from this sign-in.'}
      textOf={row => `${row.id} ${row.serviceId} ${(row.effects ?? []).join(' ')}`}
      renderRow={row => <li key={row.id}>
        <span className="access__row-main">
          <Checkbox size="xs" aria-label={row.id} checked={selected.includes(row.id)} disabled={disabled} onChange={() => toggle(row.id)} />
          <EntityLink kind="permission" id={row.id} />
        </span>
        <span className="access__row-why">{row.serviceId}, {(row.effects ?? []).join(' and ') || 'no effect listed'}
          {row.sensitive && <em className="access__flag access__flag--unchecked">sensitive</em>}</span>
      </li>} />
  </div>;
}

/**
 * One custom role: its name, parent roles, named permissions, whole-service
 * selections and content limits. The permission list is read when the form
 * opens. The role is sent whole, so what the form does not touch stays as stored.
 */
export function RoleForm({ draft, onChange, policy, creating = false, disabled = false, unchanged = false, onReview, onCancel }) {
  const { data: catalog, error, reload } = useAccessRead(`${ACCESS_API}/catalog`, 'permission list');
  const allowed = new Set(policy.roleActions ?? []);
  const parents = parentChoices(policy.roles ?? [], draft.id);
  const stuck = draft.direct.filter(id => !allowed.has(id));
  const disagree = parentsDisagree(draft, policy.roles ?? []);
  return <div className="access__form">
    <TextInput label="Name" value={draft.name} disabled={disabled} required
      description={creating ? (draft.id ? <>Its id will be <span className="access__id">{draft.id}</span>, and stays the same if the name changes later.</> : 'The id is made from the name.') : null}
      onChange={event => onChange({ ...draft, name: event.currentTarget.value })} />
    <MultiSelect label="Parent roles" description="The role also gets everything these roles give." disabled={disabled}
      data={parents.map(role => ({ value: role.id, label: role.name }))} value={draft.parents} placeholder={draft.parents.length ? undefined : 'none'}
      onChange={value => onChange({ ...draft, parents: value })} comboboxProps={{ withinPortal: true }} />
    <div>
      <p className="access__form-label">Permissions the role names<span className="access__count">{draft.direct.length}</span></p>
      {error ? <AccessProblem error={error} what="The permission list" onRetry={reload} />
        : !catalog?.permissions ? <LoadingState label="the permission list" rows={3} />
          : <PermissionPicker permissions={catalog.permissions.filter(entry => allowed.has(entry.id))} selected={draft.direct}
            disabled={disabled} onChange={direct => onChange({ ...draft, direct })} />}
      {stuck.map(id => <p key={id} className="access__row-note"><span className="access__id">{id}</span> cannot be given through a role any more.{' '}
        <Button size="compact-xs" variant="subtle" disabled={disabled} onClick={() => onChange({ ...draft, direct: draft.direct.filter(action => action !== id) })}>Remove it</Button></p>)}
      <p className="access__row-note">Only permissions a custom role may carry are listed. Privileged ones, and ones over a single person’s own records, cannot be put in one.</p>
    </div>
    {catalog?.permissions && <SelectionsField draft={draft} onChange={onChange} permissions={catalog.permissions} allowed={allowed} disabled={disabled} />}
    <LimitsField draft={draft} onChange={onChange} roles={policy.roles ?? []} mode={policy.mode} disabled={disabled} />
    <div className="access__actions">
      <Button size="sm" variant="default" disabled={disabled || unchanged || disagree.length > 0 || !draft.name.trim() || (creating && !draft.id)} onClick={onReview}>Review</Button>
      <Button size="sm" variant="subtle" disabled={disabled} onClick={onCancel}>Cancel</Button>
    </div>
  </div>;
}

/** Edit or retire a custom role, on its own page. A built-in role says why it has no editor. */
export default function RoleEditing({ data, editing }) {
  const [draft, setDraft] = useState(null);
  const { policy } = editing;
  const role = policy?.roles?.find(row => row.id === data.id);
  // The form is for the policy it was opened on. A publish, or a policy read again after somebody else changed it,
  // closes it: sending the old role whole would undo what changed in between.
  useEffect(() => { setDraft(null); }, [policy?.revision]);
  const same = (a = [], b = []) => a.length === b.length && a.every(item => b.includes(item));
  const limits = content => JSON.stringify(Object.keys(content ?? {}).sort().map(key => [key, content[key]]));
  const unchanged = Boolean(draft && role?.definition && draft.name.trim() === role.definition.name
    && same(draft.parents, role.definition.parents) && same(draft.direct, role.definition.direct)
    && same((draft.selectors ?? []).map(selectionKey), (role.definition.selectors ?? []).map(selectionKey))
    && limits(draft.content) === limits(role.definition.content));
  if (data.builtIn) return <p className="access__lock">Built-in roles are not edited here. Their permissions follow each permission’s default roles, and who has them comes from each person’s place in the household.</p>;
  if (!policy) return <EditingLock editing={editing} />;
  const stuck = role?.definition ? cannotRetire(role, policy) : null;
  const blocked = Boolean(editing.lock) || editing.held;
  return <div className="access__editing">
    <EditingLock editing={editing} />
    <ChangeReview editing={editing} roles={policy.roles} />
    {!role?.definition ? <p className="access__lock">This role is not in the policy that was just read, so it cannot be edited. It may have been retired.</p>
      : draft ? <RoleForm draft={draft} onChange={setDraft} policy={policy} disabled={blocked} unchanged={unchanged}
        onReview={() => editing.review({ kind: 'saveRole', role: { ...draft, name: draft.name.trim() } })}
        onCancel={() => { setDraft(null); editing.cancel(); }} />
        : <div className="access__actions">
          <Button size="xs" variant="default" disabled={blocked} onClick={() => setDraft({ ...role.definition, selectors: role.definition.selectors ?? [] })}>Edit this role</Button>
          <Button size="xs" variant="subtle" color="red" disabled={blocked || Boolean(stuck)} onClick={() => editing.review({ kind: 'retireRole', roleId: role.id })}>Retire this role</Button>
          {stuck && !editing.lock && <span className="access__row-note">{stuck}</span>}
        </div>}
  </div>;
}

/** `/admin/access/new-role`: a custom role, made and published in one review. */
export function NewRolePage() {
  const model = useAccessModel();
  const editing = usePolicyEditing();
  const navigate = useNavigate();
  const [draft, setDraft] = useState(blank('', ''));
  const opening = useRef(null);
  useBreadcrumbLabel(`${ACCESS_HOME}/new-role`, 'New role');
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
  const note = policyNote(model.data);
  const named = name => ({ ...draft, name, id: slug(name) ? nextId(policy?.roles ?? [], slug(name)) : '' });
  return <div className="access access--entity">
    <header className="access__head">
      <p className="access__kind">Role</p>
      <h1 className="access__title">New role</h1>
      <p className="access__lede">A custom role names permissions and can inherit from other roles. It gives nothing until it is given to a person, on that person’s page.</p>
      {note && <p className="access__note" role="note">{note}</p>}
    </header>
    {editing.loading ? <LoadingState label="the access policy" rows={4} /> : <>
      <EditingLock editing={editing} />
      <ChangeReview editing={editing} roles={policy?.roles} />
      {madeId ? <p className="access__decides">Opening <Link to={linkTo({ kind: 'role', id: madeId })}>the role’s page</Link> once the server lists it.</p>
        : policy && <RoleForm creating draft={draft} policy={policy} disabled={Boolean(editing.lock) || editing.held}
          onChange={next => setDraft(next.name === draft.name ? next : named(next.name))}
          onReview={() => editing.review({ kind: 'saveRole', role: { ...draft, name: draft.name.trim() } })}
          onCancel={() => navigate(`${ACCESS_HOME}?kind=role`)} />}
    </>}
  </div>;
}
