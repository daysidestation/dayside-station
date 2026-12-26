import React from 'react';
import { Link } from 'react-router-dom';
import { Button, SegmentedControl, Select } from '@mantine/core';
import { EntityLink, Section } from './EntityPage.jsx';
import { HEADING, PART, PERSON, WORD } from './words.js';
import { NEW_ROLE_PATH } from './accessLinks.js';
import { EditingLock } from './ChangeReview.jsx';
import PlaceRow from './Membership.jsx';

const BUILT_IN = ['owner', 'admin', 'member'];
const newAssignmentId = () => 'assignment.' + (globalThis.crypto?.randomUUID?.() ?? (Date.now() + '.' + Math.random().toString(36).slice(2)));

/**
 * Which rules answer this person's requests today, and so what the roles and
 * personal settings below are: in force, or the saved policy that decides from
 * Enforce on. Said once, above the rows it is about.
 */
export function decidesText(decidedBy, mode) {
  if (decidedBy === 'policy') return 'The access policy answers for this person today: their place, their roles and their personal settings.';
  if (decidedBy === 'profile') {
    return mode === 'warn' ? 'The old checks answer for this person today, from their place and the roles on their profile. The roles and personal settings below are the saved policy: warnings use them, and they refuse nothing until Enforce is on.'
      : mode === 'off' ? 'The old checks answer for this person today, from their place and the roles on their profile. The roles and personal settings below are the saved policy, which is not used until warnings are on.'
        : 'The old checks answer for this person today, from their place and the roles on their profile.';
  }
  return 'It could not be read which rules answer for this person today.';
}
/** Whether a row from the policy is in force today, or waits for Enforce. */
export const standingOf = decidedBy => (decidedBy === 'policy' ? WORD.inForce : decidedBy === 'profile' ? WORD.fromEnforce : null);

/**
 * The roles this person has in the policy. With the policy read, assignments
 * come from it, so a published change shows at once; the place comes from
 * the household's people either way.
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
  if (data.ageClass !== 'adult') return 'Roles are given to adults who can sign in. This person’s access comes from their place in the household.';
  return 'This is the sign-in you are using. An administrator cannot give themself a role; another administrator can.';
}

const THROUGH = {
  membership: 'comes with the place',
  assignment: 'given in the access policy',
  idle: 'given in the access policy, and not in force: this person cannot use it as things stand',
};
const ACCESS = { allowed: 'Allowed', conditional: 'Allowed when signed in', denied: 'Not allowed', unavailable: 'Not available to them' };

function whyOf(row) {
  if (row.exceptions?.length) return 'by the personal setting';
  if (row.effect !== 'allow') return 'no role gives it';
  const role = row.roleSources?.[0]?.paths?.[0]?.[0];
  return role ? <>through role <EntityLink kind="role" id={role} /></> : 'through a role';
}

/** The last row of the roles, in Edit: choosing a role is the change, and it goes straight to the review. */
function GiveRole({ data, editing }) {
  const { policy } = editing;
  const held = new Set(rolesOf(data, policy).map(row => row.id));
  const reason = cannotGive(data, policy);
  const household = new Set(policy?.householdRoles ?? []);
  const empty = role => !role.direct?.length && !role.inherited?.length && !role.future?.length;
  const options = (policy?.roles ?? []).filter(role => !BUILT_IN.includes(role.id) && !held.has(role.id))
    .map(role => ({ value: role.id, disabled: !household.has(role.id), bound: !household.has(role.id) && !empty(role),
      label: household.has(role.id) ? role.name : empty(role) ? `${role.name} (gives no permission yet)` : `${role.name} (bound to one machine)` }));
  const blocked = Boolean(editing.lock) || Boolean(reason) || editing.held;
  const bound = options.some(option => option.bound);
  return <li className="access-through__row access-through__row--add">
    <span className="access-through__label">Role</span>
    <span className="access-through__value">
      <Select size="xs" className="access-through__give" aria-label="Role to give" placeholder={options.length ? 'Give a role' : 'No other role to give'} data={options}
        value={null} disabled={blocked || !options.length} searchable comboboxProps={{ withinPortal: true }}
        onChange={roleId => { if (roleId) editing.review({ kind: 'assign', assignment: { id: newAssignmentId(), roleId, subject: { kind: 'person', id: data.id }, resource: null } }); }} />
      <Link className="access-through__new" to={NEW_ROLE_PATH}>New role</Link>
      {reason && !editing.lock && <span className="access-through__note">{reason}</span>}
      {!reason && bound && !editing.lock && <span className="access-through__note">A role with a permission bound to one machine cannot be given yet.</span>}
    </span>
  </li>;
}

const SETTING = [{ value: 'inherit', label: 'Follow roles' }, { value: 'allow', label: 'Allow' }, { value: 'deny', label: 'Deny' }];

/** One personal setting: the permission, what it is set to, and in Edit the control that changes it. */
function PersonalRow({ data, row, editing, edit, standing }) {
  const value = row.exceptions?.[0]?.effect ?? 'inherit';
  return <li className="access-through__row">
    <span className="access-through__label">Personal</span>
    <span className="access-through__value"><EntityLink kind="permission" id={row.action} />
      <span className="access-through__note">{value === 'inherit' ? <>{ACCESS[row.access] ?? row.access}, {whyOf(row)}</> : value === 'deny' ? 'denied, whatever their roles give' : 'allowed, whatever their roles give'}</span></span>
    <span className="access-through__state">{value === 'inherit' ? null : standing}</span>
    {edit && <span className="access-through__control">
      <SegmentedControl size="xs" aria-label={`Personal setting for ${row.action}`} value={value}
        disabled={!row.editable || Boolean(editing.lock) || editing.held} data={SETTING}
        onChange={effect => { if (effect !== value) editing.review({ personId: data.id, action: row.action, effect }); }} /></span>}
  </li>;
}

/**
 * "Gets access through": this person's place, then their roles and personal
 * settings in the access policy, one row each. What is in force today is said
 * on every row, so the page never shows a saved value as if it decided.
 * In Edit a role row gains Remove, the last row gives a role, the place and the
 * personal settings become controls; each change goes straight to the review.
 */
export default function PersonAccess({ data, model, editing = null, membership = null, edit = false }) {
  const policy = editing?.policy ?? null;
  const roles = rolesOf(data, policy).filter(row => !(membership?.membership && row.through === 'membership'));
  const canEdit = Boolean(edit && editing && policy);
  const standing = standingOf(data.decidedBy);
  const mine = (policy?.permissions ?? []).filter(row => row.personId === data.id);
  const settings = mine.filter(row => row.exceptions?.length);
  const listed = new Set(settings.map(row => row.action));
  // Without the policy read, or for a setting it does not list, the page's own copy says what is set.
  const others = data.exceptions.filter(row => !listed.has(row.permission));
  const unset = mine.filter(row => row.editable && !row.exceptions?.length);
  const blocked = Boolean(editing?.lock) || Boolean(editing?.held);
  return <Section title={HEADING.arrives} id={PART.getsAccess}>
    {editing && <EditingLock editing={editing} />}
    {/* What is in force is on each row. What Edit changes, against what answers today, is said once, here. */}
    {edit && <p className="access__edit-note" role="note">{PERSON.editNote(data.decidedBy, model?.mode)}</p>}
    <ul className={`access-through${edit ? ' access-through--edit' : ''}`}>
      <PlaceRow data={data} editing={membership} edit={edit} />
      {data.decidedBy !== 'policy' && data.profileRoles !== undefined && <li className="access-through__row">
        <span className="access-through__label">Profile roles</span>
        <span className="access-through__value">{data.profileRoles === null ? <><span className="access__unknown-figure">?</span> <span className="access-through__note">the profile could not be read</span></>
          : data.profileRoles.length ? <span className="access__run">{data.profileRoles.map(id => <span key={id} className="access__id">{id}</span>)}</span>
            : <span className="access__none">none</span>}
        <span className="access-through__note">read by {WORD.oldChecks}; <Link to="/admin/household/members">edited on the Members page</Link></span></span>
        <span className="access-through__state">{data.decidedBy === 'profile' ? WORD.inForce : null}</span>
        {edit && <span className="access-through__control" />}
      </li>}
      {roles.map(row => <li key={`${row.id}:${row.through}:${row.assignmentId ?? ''}`} className="access-through__row">
        <span className="access-through__label">{row.through === 'membership' ? 'Place' : 'Role'}</span>
        <span className="access-through__value"><EntityLink kind="role" id={row.id} />
          <span className="access-through__note">{row.through === 'group' ? <>through the group <span className="access__id">{row.groupId}</span></> : THROUGH[row.through] ?? row.through}
            {row.resource && <> only on {row.resource.type} {row.resource.id}</>}</span></span>
        <span className="access-through__state">{row.through === 'membership' ? WORD.inForce : row.through === 'idle' ? null : standing}</span>
        {edit && <span className="access-through__control">{canEdit && (row.assignmentId
          ? <Button size="compact-xs" variant="subtle" disabled={blocked} aria-label={`Remove role ${row.id}`}
            onClick={() => editing.review({ kind: 'revoke', assignmentId: row.assignmentId })}>Remove</Button>
          : row.group
            // The role stays with the group. This person leaves it, which the same preview and publish cover.
            ? <Button size="compact-xs" variant="subtle" disabled={blocked} aria-label={`Leave group ${row.groupId}, which gives role ${row.id}`}
              onClick={() => editing.review({ kind: 'saveGroup', group: { id: row.group.id, personIds: row.group.personIds.filter(id => id !== data.id) } })}>Leave group</Button>
            : null)}</span>}
      </li>)}
      {settings.map(row => <PersonalRow key={row.action} data={data} row={row} editing={editing} edit={canEdit} standing={standing} />)}
      {others.map(row => <li key={row.id} className="access-through__row">
        <span className="access-through__label">Personal</span>
        <span className="access-through__value"><EntityLink kind="permission" id={row.permission} />
          <span className="access-through__note">{row.effect === 'deny' ? 'denied' : 'allowed'}, whatever their roles give</span></span>
        <span className="access-through__state">{standing}</span>
        {edit && <span className="access-through__control" />}
      </li>)}
      {canEdit && <GiveRole data={data} editing={editing} />}
    </ul>
    {!roles.length && !settings.length && !others.length && !membership?.membership && <p className="access__none">No role and no personal setting.</p>}
    {canEdit && unset.length > 0 && <details className="access__group access__group--settings">
      <summary><span className="access__group-name">Give a personal setting</span>
        <span className="access__group-count">{unset.length.toLocaleString()} permissions can take one; all follow this person’s roles</span></summary>
      <ul className="access-through access-through--edit">{unset.map(row => <PersonalRow key={row.action} data={data} row={row} editing={editing} edit standing={standing} />)}</ul>
    </details>}
    {canEdit && !unset.length && !settings.length && <p className="access__row-note">A personal allow or deny can be set only for another adult who can sign in, and only for the money permissions that are plain reads.</p>}
  </Section>;
}
