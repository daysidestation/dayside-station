import React from 'react';
import { useParams } from 'react-router-dom';
import EntityPage, { EntityLink, Facts, LinkRun, PagedRows, Section } from './EntityPage.jsx';
import RoleEditing from './RoleEditing.jsx';
import { useAccessEntity } from './useAccessModel.js';
import { usePolicyEditing } from './usePolicyEditing.js';

const THROUGH = {
  membership: 'as a household member with this role',
  assignment: 'by an assignment in the access policy',
};

function PermissionRows({ rows, none, why }) {
  return <PagedRows rows={rows} label="permissions" none={none}
    textOf={row => `${row.id} ${row.from ?? ''}`}
    renderRow={row => <li key={row.id}>
      <span className="access__row-main"><EntityLink kind="permission" id={row.id} /></span>
      {why && <span className="access__row-why">{why(row)}</span>}
    </li>} />;
}

const asRows = ids => (ids ?? []).map(id => ({ id }));

export function RoleView({ data, editing = null }) {
  return <>
    <Facts rows={[
      ['Name', data.name && data.name !== data.id ? data.name : null],
      ['Kind', data.builtIn ? 'Built in. Its permissions follow each permission\u2019s default roles.' : 'Custom, defined in the access policy.'],
      ['Parent roles', <LinkRun kind="role" ids={data.parents} none="none" />],
    ]} />
    {editing && <RoleEditing data={data} editing={editing} />}
    <Section title="Named in the role" count={data.direct.length} job="Permissions the role lists by id.">
      <PermissionRows rows={asRows(data.direct)} none="none" />
    </Section>
    <Section title="By default or selection" count={data.selected.length}
      job="Permissions the role gets because they name it as a default role, or because the role selects a whole service.">
      <PermissionRows rows={asRows(data.selected)} none="none" />
    </Section>
    <Section title="From parent roles" count={data.inherited.length} job="Permissions that arrive through a role this one inherits.">
      <PermissionRows rows={data.inherited} none="none" why={row => <>from <EntityLink kind="role" id={row.from} /></>} />
    </Section>
    {data.denied?.length > 0 && <Section title="Denied" count={data.denied.length} job="Permissions this role is refused, whatever else grants them.">
      <PermissionRows rows={asRows(data.denied)} none="none" />
    </Section>}
    <Section title="Held by" count={data.holders.length} job="Only people hold roles. Shared screens and background services never do.">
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
