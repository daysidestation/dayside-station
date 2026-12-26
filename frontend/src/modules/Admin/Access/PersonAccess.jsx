import React from 'react';
import { Link } from 'react-router-dom';
import { Button, SegmentedControl, Select } from '@mantine/core';
import { EntityLink, Section } from './EntityPage.jsx';
import { COMMON, HEADING, KIND, PART, PERSON, ROLE_EDIT, WORD } from './words.js';
import { MODE_PATH, NEW_ROLE_PATH } from './accessLinks.js';
import { EditingLock } from './ChangeReview.jsx';
import PlaceRow from './Membership.jsx';

const BUILT_IN = ['owner', 'admin', 'member'];
const newAssignmentId = () => 'assignment.' + (globalThis.crypto?.randomUUID?.() ?? (Date.now() + '.' + Math.random().toString(36).slice(2)));

/**
 * Which rules answer this person's requests today, and so what the roles and
 * personal settings below are: in force, or the saved policy that decides from
 * Enforce on. Said once, above the rows it is about.
 */
export const decidesText = (decidedBy, mode) => PERSON.decides(decidedBy, mode);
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
  if (!data.signIn) return PERSON.cannotGive.noAccount;
  if (data.ageClass !== 'adult') return PERSON.cannotGive.notAdult;
  return PERSON.cannotGive.self;
}

const THROUGH = { membership: WORD.comesWithPlace, ...PERSON.through };

function whyOf(row) {
  if (row.exceptions?.length) return PERSON.bySetting;
  if (row.effect !== 'allow') return PERSON.noRoleGives;
  const role = row.roleSources?.[0]?.paths?.[0]?.[0];
  return role ? <>{PERSON.throughRole} <EntityLink kind="role" id={role} /></> : PERSON.throughARole;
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
      label: household.has(role.id) ? role.name : empty(role) ? PERSON.roleEmpty(role.name) : PERSON.roleBound(role.name) }));
  const blocked = Boolean(editing.lock) || Boolean(reason) || editing.held;
  const bound = options.some(option => option.bound);
  return <li className="access-through__row access-through__row--add">
    <span className="access-through__label">{KIND.role.one}</span>
    <span className="access-through__value">
      <Select size="xs" className="access-through__give" aria-label={PERSON.roleToGive} placeholder={options.length ? PERSON.giveRole : PERSON.noOtherRole} data={options}
        value={null} disabled={blocked || !options.length} searchable comboboxProps={{ withinPortal: true }}
        onChange={roleId => { if (roleId) editing.review({ kind: 'assign', assignment: { id: newAssignmentId(), roleId, subject: { kind: 'person', id: data.id }, resource: null } }); }} />
      <Link className="access-through__new" to={NEW_ROLE_PATH}>{ROLE_EDIT.newRole}</Link>
      {reason && !editing.lock && <span className="access-through__note">{reason}</span>}
      {!reason && bound && !editing.lock && <span className="access-through__note">{PERSON.boundNote}</span>}
    </span>
  </li>;
}

const SETTING = ['inherit', 'allow', 'deny'].map(value => ({ value, label: PERSON.setting[value] }));

/** One personal setting: the permission, what it is set to, and in Edit the control that changes it. */
function PersonalRow({ data, row, editing, edit, standing }) {
  const value = row.exceptions?.[0]?.effect ?? 'inherit';
  return <li className="access-through__row">
    <span className="access-through__label">{PERSON.personal}</span>
    <span className="access-through__value"><EntityLink kind="permission" id={row.action} />
      <span className="access-through__note">{value === 'inherit' ? <>{PERSON.access[row.access] ?? row.access}, {whyOf(row)}</> : PERSON.setTo(value)}</span></span>
    <span className="access-through__state">{value === 'inherit' ? null : standing}</span>
    {edit && <span className="access-through__control">
      <SegmentedControl size="xs" aria-label={PERSON.settingFor(row.action)} value={value}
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
    {edit && <p className="access__edit-note">{PERSON.editNote(data.decidedBy)}{data.decidedBy !== 'policy' && <> <Link to={MODE_PATH}>{PERSON.modeLink}</Link></>}</p>}
    <ul className={`access-through${edit ? ' access-through--edit' : ''}`}>
      <PlaceRow data={data} editing={membership} edit={edit} />
      {data.decidedBy !== 'policy' && data.profileRoles !== undefined && <li className="access-through__row">
        <span className="access-through__label">{PERSON.profileRoles}</span>
        <span className="access-through__value">{data.profileRoles === null && <><span className="access__unknown-figure">?</span> <span className="access-through__note">{PERSON.profileUnread}</span></>}
          {data.profileRoles?.length > 0 && <span className="access__run">{data.profileRoles.map(id => <span key={id} className="access__id">{id}</span>)}</span>}
          {data.profileRoles?.length === 0 && <span className="access__none">{COMMON.none}</span>}
        <span className="access-through__note">{PERSON.readByOld} <Link to="/admin/household/members">{PERSON.editedOnMembers}</Link></span></span>
        <span className="access-through__state">{data.decidedBy === 'profile' ? WORD.inForce : null}</span>
        {edit && <span className="access-through__control" />}
      </li>}
      {roles.map(row => <li key={[row.id, row.through, row.assignmentId ?? ''].join(':')} className="access-through__row">
        <span className="access-through__label">{row.through === 'membership' ? PERSON.place : KIND.role.one}</span>
        <span className="access-through__value"><EntityLink kind="role" id={row.id} />
          <span className="access-through__note">{row.through === 'group' ? <>{PERSON.throughGroup} <span className="access__id">{row.groupId}</span></> : THROUGH[row.through] ?? row.through}
            {row.resource && <> {PERSON.onlyOn(row.resource)}</>}</span></span>
        <span className="access-through__state">{row.through === 'membership' ? WORD.inForce : row.through === 'idle' ? null : standing}</span>
        {edit && <span className="access-through__control">
          {canEdit && row.assignmentId && <Button size="compact-xs" variant="subtle" disabled={blocked} aria-label={PERSON.removeRole(row.id)}
            onClick={() => editing.review({ kind: 'revoke', assignmentId: row.assignmentId })}>{COMMON.remove}</Button>}
          {/* The role stays with the group. This person leaves it, which the same preview and publish cover. */}
          {canEdit && !row.assignmentId && row.group && <Button size="compact-xs" variant="subtle" disabled={blocked} aria-label={PERSON.leaveGroupFor(row.groupId, row.id)}
            onClick={() => editing.review({ kind: 'saveGroup', group: { id: row.group.id, personIds: row.group.personIds.filter(id => id !== data.id) } })}>{PERSON.leaveGroup}</Button>}
        </span>}
      </li>)}
      {settings.map(row => <PersonalRow key={row.action} data={data} row={row} editing={editing} edit={canEdit} standing={standing} />)}
      {others.map(row => <li key={row.id} className="access-through__row">
        <span className="access-through__label">{PERSON.personal}</span>
        <span className="access-through__value"><EntityLink kind="permission" id={row.permission} />
          <span className="access-through__note">{PERSON.setTo(row.effect)}</span></span>
        <span className="access-through__state">{standing}</span>
        {edit && <span className="access-through__control" />}
      </li>)}
      {canEdit && <GiveRole data={data} editing={editing} />}
    </ul>
    {!roles.length && !settings.length && !others.length && !membership?.membership && <p className="access__none">{PERSON.nothing}</p>}
    {canEdit && unset.length > 0 && <details className="access__group access__group--settings">
      <summary><span className="access__group-name">{PERSON.giveSetting}</span>
        <span className="access__group-count">{PERSON.canTake(unset.length)}</span></summary>
      <ul className="access-through access-through--edit">{unset.map(row => <PersonalRow key={row.action} data={data} row={row} editing={editing} edit standing={standing} />)}</ul>
    </details>}
    {canEdit && !unset.length && !settings.length && <p className="access__row-note">{PERSON.settingLimits}</p>}
  </Section>;
}
