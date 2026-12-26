import React from 'react';
import { Button } from '@mantine/core';
import { useParams } from 'react-router-dom';
import EntityPage, { EntityLink, Facts, LinkRun, PagedRows, Section } from './EntityPage.jsx';
import ChangeReview from './ChangeReview.jsx';
import RoleEditing from './RoleEditing.jsx';
import { RoleContent, RoleSelections } from './RoleLimits.jsx';
import { useAccessEntity } from './useAccessModel.js';
import { usePolicyEditing } from './usePolicyEditing.js';

const THROUGH = {
  membership: 'as a household member with this role',
  assignment: 'by an assignment in the access policy',
};

function PermissionRows({ rows, none, why }) {
  return <PagedRows rows={rows} label="permissions" none={none} className={why ? 'access__rows--cols' : 'access__rows--ids'}
    textOf={row => `${row.id} ${row.from ?? ''}`}
    renderRow={row => <li key={row.id}>
      <span className="access__row-main"><EntityLink kind="permission" id={row.id} /></span>
      {why && <span className="access__row-why">{why(row)}</span>}
    </li>} />;
}

const asRows = ids => (ids ?? []).map(id => ({ id }));

/** The groups this role is given to in the policy. Taking it away goes through the same preview and publish. */
export function GroupsWithRole({ roleId, editing, ownReview = false }) {
  const policy = editing?.policy;
  const rows = (policy?.assignments ?? []).filter(row => row.roleId === roleId && row.subject?.kind === 'group');
  if (!rows.length) return null;
  return <Section title="Given to groups" count={rows.length}
    job="Everyone in the group holds the role. A person leaves a group on their own page.">
    {/* A built-in role has no editor above to show the review in. */}
    {ownReview && <ChangeReview editing={editing} roles={policy.roles} />}
    <ul className="access__rows access__rows--edit">{rows.map(row => {
      const members = (policy.groups ?? []).find(group => group.id === row.subject.id)?.personIds ?? [];
      return <li key={row.id}>
        <span className="access__row-main"><span className="access__id">{row.subject.id}</span>
          {row.resource && <span className="access__row-note">only on {row.resource.type} {row.resource.id}</span>}</span>
        <span className="access__row-why">{members.length ? <LinkRun kind="person" ids={members} /> : 'nobody is in this group'}</span>
        <Button size="compact-xs" variant="subtle" disabled={Boolean(editing.lock) || editing.held} aria-label={`Take the role from group ${row.subject.id}`}
          onClick={() => editing.review({ kind: 'revoke', assignmentId: row.id })}>Remove</Button>
      </li>;
    })}</ul>
  </Section>;
}

export function RoleView({ data, editing = null }) {
  // Selections and limits are part of the stored role, which the policy read carries. Built-in roles have neither.
  const stored = data.builtIn ? null : editing?.policy?.roles?.find(row => row.id === data.id) ?? null;
  return <>
    <Facts rows={[
      ['Name', data.name && data.name !== data.id ? data.name : null],
      ['Kind', data.builtIn ? 'Built in. Its permissions follow each permission\u2019s default roles.' : 'Custom, defined in the access policy.'],
      ['Parent roles', <LinkRun kind="role" ids={data.parents} none="none" />],
    ]} />
    {editing && <RoleEditing data={data} editing={editing} />}
    <Section title="Named in the role" count={data.direct.length} width={stored ? 'third' : 'half'} job="Permissions the role lists by id.">
      <PermissionRows rows={asRows(data.direct)} none="none" />
    </Section>
    {stored && <RoleSelections role={stored} />}
    <Section title="By default or selection" count={data.selected.length} width={stored ? 'third' : 'half'}
      job="Permissions the role gets because they name it as a default role, or because the role selects a whole service.">
      <PermissionRows rows={asRows(data.selected)} none="none" />
    </Section>
    <Section title="From parent roles" count={data.inherited.length} job="Permissions that arrive through a role this one inherits.">
      {!data.inherited.length && <p className="access__none">none</p>}
      {/* One list for each parent, so the parent is said once and not on every line. */}
      {[...new Set(data.inherited.map(row => row.from))].map(parent => {
        const rows = data.inherited.filter(row => row.from === parent);
        return <div key={parent} role="group" aria-label={`From ${parent}`}>
          <h3>From <EntityLink kind="role" id={parent} /><span className="access__count">{rows.length}</span></h3>
          <PagedRows rows={rows} label="permissions" className="access__rows--index" textOf={row => row.id}
            renderRow={row => <li key={row.id}><span className="access__row-main"><EntityLink kind="permission" id={row.id} /></span></li>} />
        </div>;
      })}
    </Section>
    {data.denied?.length > 0 && <Section title="Denied" count={data.denied.length} width="third" job="Permissions this role is refused, whatever else grants them.">
      <PermissionRows rows={asRows(data.denied)} none="none" />
    </Section>}
    {stored && <RoleContent role={stored} mode={editing.policy.mode} />}
    {editing && <GroupsWithRole roleId={data.id} editing={editing} ownReview={Boolean(data.builtIn)} />}
    <Section title="Held by" count={data.holders.length} width="third" job="Only people hold roles. Shared screens and background services never do.">
      <PagedRows rows={data.holders} label="people" none="Nobody holds this role."
        textOf={row => row.id}
        renderRow={row => <li key={row.id}>
          <span className="access__row-main"><EntityLink kind="person" id={row.id} /></span>
          <span className="access__row-why">{THROUGH[row.through] ?? row.through}</span>
        </li>} />
    </Section>
  </>;
}

export default function RolePage() {
  const { id } = useParams();
  const resource = useAccessEntity('role', id);
  const editing = usePolicyEditing({ onPublished: resource.reload });
  return <EntityPage kind="role" id={id} resource={resource} published={editing.published?.revision ?? null}>
    {data => <RoleView data={data} editing={editing} />}
  </EntityPage>;
}
