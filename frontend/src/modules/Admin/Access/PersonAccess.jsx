import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, SegmentedControl, Select } from '@mantine/core';
import { EntityLink, Facts, PagedRows, Section } from './EntityPage.jsx';
import ChangeReview, { EditingLock } from './ChangeReview.jsx';

const BUILT_IN = ['owner', 'admin', 'member'];
const newAssignmentId = () => 'assignment.' + (globalThis.crypto?.randomUUID?.() ?? (Date.now() + '.' + Math.random().toString(36).slice(2)));

/** Which rules answer this person's requests today, and what the policy below is for. */
export function decidesText(decidedBy, mode) {
  if (decidedBy === 'policy') return 'The access policy decides for this person: the roles and personal settings below.';
  if (decidedBy === 'profile') {
    return mode === 'warn' ? 'Today’s checks decide for this person, from the Assigned Roles on their profile. The access policy below is what warnings judge by; it blocks nothing.'
      : mode === 'off' ? 'Today’s checks decide for this person, from the Assigned Roles on their profile. The access policy below is not used until warnings are on.'
        : 'Today’s checks decide for this person, from the Assigned Roles on their profile.';
  }
  return 'It could not be read which rules decide for this person today.';
}

/**
 * The roles this person has in the policy. With the policy read, assignments
 * come from it, so a published change shows at once; membership roles come
 * from the member list either way.
 */
export function rolesOf(data, policy) {
  if (!policy) return data.roles.map(row => ({ ...row, assignmentId: null }));
  const membership = data.roles.filter(row => row.through === 'membership');
  const direct = (policy.directAssignments ?? []).filter(row => row.personId === data.id)
    .map(row => ({ id: row.roleId, through: 'assignment', assignmentId: row.id, resource: row.resource ?? null }));
  const derived = (policy.derivedAssignments ?? []).filter(row => row.personId === data.id)
    .map(row => ({ id: row.roleId, through: 'group', groupId: row.groupId, assignmentId: null,
      group: (policy.groups ?? []).find(group => group.id === row.groupId) ?? null }));
  // Given in the policy and not in force: the person cannot use it as things stand. It can still be taken away.
  const idle = (policy.unavailableAssignments ?? []).filter(row => row.personId === data.id && !row.groupId)
    .map(row => ({ id: row.roleId, through: 'idle', assignmentId: row.id, resource: row.resource ?? null }));
  return [...membership.map(row => ({ ...row, assignmentId: null })), ...direct, ...derived, ...idle];
}

/** Why a role cannot be given to this person, or null when it can. The server enforces each of these. */
export function cannotGive(data, policy) {
  if (!policy) return null;
  if ((policy.assignmentSubjects ?? []).some(row => row.kind === 'person' && row.id === data.id)) return null;
  if (!data.signIn) return 'This person has no account, so a role would give them nothing.';
  if (data.ageClass !== 'adult') return 'Roles are given to adults who can sign in. This person’s access comes from the member list.';
  return 'This is the sign-in you are using. An administrator cannot give themself a role; another administrator can.';
}

const THROUGH = {
  membership: 'as a household member with this role; set on the member list',
  assignment: 'given in the access policy',
  idle: 'given in the access policy, and not in force: this person cannot use it as things stand',
};
const ACCESS = { allowed: 'Allowed', conditional: 'Allowed when signed in', denied: 'Not allowed', unavailable: 'Cannot use it' };

function whyOf(row) {
  if (row.exceptions?.length) return 'by the personal setting';
  if (row.effect !== 'allow') return 'no role gives it';
  const role = row.roleSources?.[0]?.paths?.[0]?.[0];
  return role ? <>through role <EntityLink kind="role" id={role} /></> : 'through a role';
}

function GiveRole({ data, editing }) {
  const [roleId, setRoleId] = useState(null);
  const { policy } = editing;
  const held = new Set(rolesOf(data, policy).map(row => row.id));
  const reason = cannotGive(data, policy);
  const household = new Set(policy?.householdRoles ?? []);
  const empty = role => !role.direct?.length && !role.inherited?.length && !role.future?.length;
  const options = (policy?.roles ?? []).filter(role => !BUILT_IN.includes(role.id) && !held.has(role.id))
    .map(role => ({ value: role.id, disabled: !household.has(role.id), bound: !household.has(role.id) && !empty(role),
      label: household.has(role.id) ? role.name : empty(role) ? `${role.name} (gives no permission yet)` : `${role.name} (bound to one device)` }));
  const blocked = Boolean(editing.lock) || Boolean(reason) || editing.held;
  const bound = options.some(option => option.bound);
  return <div className="access__give">
    <div className="access__give-row">
      <Select size="xs" aria-label="Role to give" placeholder={options.length ? 'Give a role' : 'No other role to give'} data={options}
        value={roleId} onChange={setRoleId} disabled={blocked || !options.length} searchable comboboxProps={{ withinPortal: true }} />
      <Button size="xs" variant="default" disabled={blocked || !roleId}
        onClick={() => { editing.review({ kind: 'assign', assignment: { id: newAssignmentId(), roleId, subject: { kind: 'person', id: data.id }, resource: null } }); setRoleId(null); }}>
        Review</Button>
      <Link to="/admin/access/new-role">Create a role</Link>
    </div>
    {reason && !editing.lock && <p className="access__row-note">{reason}</p>}
    {!reason && !editing.lock && <p className="access__row-note">Owner, Administrator and Member come from the member list, not from here: see Place in the household above.
      {bound && ' A role with a permission bound to one device cannot be assigned yet.'}</p>}
  </div>;
}

function PersonalSettings({ data, editing }) {
  const { policy } = editing;
  const mine = (policy?.permissions ?? []).filter(row => row.personId === data.id);
  const rows = mine.filter(row => row.editable || row.exceptions?.length);
  const listed = new Set(rows.map(row => row.action));
  const others = data.exceptions.filter(row => !listed.has(row.permission));
  const anyEditable = rows.some(row => row.editable);
  const set = rows.filter(row => row.exceptions?.length), unset = rows.filter(row => !row.exceptions?.length);
  const setting = row => {
    const value = row.exceptions?.[0]?.effect ?? 'inherit';
    return <li key={row.action}>
      <span className="access__row-main"><EntityLink kind="permission" id={row.action} /></span>
      <span className="access__row-why">{ACCESS[row.access] ?? row.access}, {whyOf(row)}</span>
      <SegmentedControl size="xs" aria-label={`Personal setting for ${row.action}`} value={value}
        disabled={!row.editable || Boolean(editing.lock) || editing.held}
        data={[{ value: 'inherit', label: 'Follow roles' }, { value: 'allow', label: 'Allow' }, { value: 'deny', label: 'Deny' }]}
        onChange={effect => { if (effect !== value) editing.review({ personId: data.id, action: row.action, effect }); }} />
    </li>;
  };
  return <>
    <h3>Personal allow and deny<span className="access__count">{rows.filter(row => row.exceptions?.length).length + others.length}</span></h3>
    {!editing.lock && <p className="access__row-note access__caption">{anyEditable
      ? 'A personal allow or deny can be set for the money permissions that are plain reads. Everything else is given through roles.'
      : 'A personal allow or deny can be set only for another adult who can sign in, and only for the money permissions that are plain reads. Everything else is given through roles.'}</p>}
    {set.length > 0 && <ul className="access__rows access__rows--edit">{set.map(setting)}</ul>}
    {others.length > 0 && <ul className="access__rows">{others.map(row => <li key={row.id}>
      <span className="access__row-main"><EntityLink kind="permission" id={row.permission} /></span>
      <span className="access__row-why">{row.effect === 'deny' ? 'denied' : 'allowed'} by personal setting <span className="access__id">{row.id}</span></span>
    </li>)}</ul>}
    {!set.length && !others.length && <p className="access__none">none</p>}
    {unset.length > 0 && <details className="access__group access__group--settings">
      <summary><span className="access__group-name">Permissions that can take a personal setting</span>
        <span className="access__group-count">{unset.length.toLocaleString()} following this person’s roles</span></summary>
      <ul className="access__rows access__rows--edit">{unset.map(setting)}</ul>
    </details>}
  </>;
}

/**
 * How a person gets access: which rules decide today, the roles on their
 * profile, and their roles and personal settings in the access policy. With
 * `editing` the policy part is changed here, through preview and publish.
 */
export default function PersonAccess({ data, model, editing = null, membership = null }) {
  const policy = editing?.policy ?? null;
  const roles = rolesOf(data, policy);
  const canEdit = Boolean(editing && policy);
  return <Section title="How this person gets access" job="A person gets access through roles and personal settings in the access policy.">
    <Facts rows={[
      ['Decides today', <>{decidesText(data.decidedBy, model?.mode)}</>],
      ['Assigned Roles on the profile', data.profileRoles === undefined ? null
        : data.profileRoles === null ? <><span className="access__unknown-figure">?</span> <span className="access__row-extra">the profile could not be read</span></>
          : <>{data.profileRoles.length ? <span className="access__run">{data.profileRoles.map(id => <span key={id} className="access__id">{id}</span>)}</span>
            : <span className="access__none">none</span>}
          <span className="access__row-extra">used by today’s checks; <Link to="/admin/household/members">edited on the Members page</Link>{membership ? ', except Owner and Administrator, which are set above' : ''}</span></>],
    ]} />
    {editing && <EditingLock editing={editing} />}
    {editing && <ChangeReview editing={editing} roles={policy?.roles} />}
    <div className="access__split">
    <div>
    <h3>Roles in the access policy<span className="access__count">{roles.length}</span></h3>
    {roles.length ? <ul className={`access__rows${canEdit ? ' access__rows--edit' : ''}`}>{roles.map(row => <li key={`${row.id}:${row.through}:${row.assignmentId ?? ''}`}>
      <span className="access__row-main"><EntityLink kind="role" id={row.id} /></span>
      <span className="access__row-why">{row.through === 'group' ? <>through the group <span className="access__id">{row.groupId}</span></> : THROUGH[row.through] ?? row.through}
        {row.resource && <span className="access__row-extra">only on {row.resource.type} {row.resource.id}</span>}</span>
      {canEdit && (row.assignmentId
        ? <Button size="compact-xs" variant="subtle" disabled={Boolean(editing.lock) || editing.held} aria-label={`Remove role ${row.id}`}
          onClick={() => editing.review({ kind: 'revoke', assignmentId: row.assignmentId })}>Remove</Button>
        : row.group
          // The role stays with the group. This person leaves it, which the same preview and publish cover.
          ? <Button size="compact-xs" variant="subtle" disabled={Boolean(editing.lock) || editing.held} aria-label={`Leave group ${row.groupId}, which gives role ${row.id}`}
            onClick={() => editing.review({ kind: 'saveGroup', group: { id: row.group.id, personIds: row.group.personIds.filter(id => id !== data.id) } })}>Leave group</Button>
          : <span />)}
    </li>)}</ul> : <p className="access__none">none</p>}
    {canEdit && roles.some(row => row.group) && <p className="access__row-note">A role held through a group is taken from one person by taking them out of the group.
      To take it from the whole group, open the role.</p>}
    {canEdit && <GiveRole data={data} editing={editing} />}
    </div>
    <div>
    {canEdit ? <PersonalSettings data={data} editing={editing} /> : <>
      <h3>Personal allow and deny<span className="access__count">{data.exceptions.length}</span></h3>
      <PagedRows rows={data.exceptions} label="settings" none="none" textOf={row => `${row.permission} ${row.effect} ${row.id}`}
        renderRow={row => <li key={row.id}>
          <span className="access__row-main"><EntityLink kind="permission" id={row.permission} /></span>
          <span className="access__row-why">{row.effect === 'deny' ? 'denied' : 'allowed'} by personal setting <span className="access__id">{row.id}</span></span>
        </li>} />
    </>}
    </div>
    </div>
  </Section>;
}
