import React from 'react';
import { useParams } from 'react-router-dom';
import EntityPage, { EntityLink, Facts, LinkRun, OperationRow, PagedRows, Section } from './EntityPage.jsx';
import CallersList from './CallersList.jsx';
import RefusalsFor from './Refusals.jsx';
import { useAccessEntity } from './useAccessModel.js';

const HOW = {
  direct: 'named in the role',
  default: 'by default',
  inherited: 'from a parent role',
};

export function PermissionView({ data, model }) {
  return <>
    <Facts rows={[
      ['Service', data.serviceId],
      ['Effects', data.effects?.length ? data.effects.join(', ') : null],
      ['Scope', data.scope],
      ['Sensitive', data.sensitive ? 'Yes. No role gets it by default; it is granted by name.' : 'No'],
      ['Default roles', <LinkRun kind="role" ids={data.defaultRoles} none="none" />],
    ]} />
    <Section title="Needed by" count={data.operations.length} job="The APIs and UI views that ask for this permission.">
      <PagedRows rows={data.operations} label="operations" none="Nothing asks for this permission."
        textOf={row => `${row.operation} ${row.id} ${row.channel}`}
        renderRow={row => <OperationRow key={row.id} row={row} />} />
    </Section>
    <Section title="Granted by" count={data.roles.length} job="The roles that give this permission, and how each comes to have it.">
      <PagedRows rows={data.roles} label="roles" none="No role grants it. It reaches a person only through a personal grant."
        textOf={row => row.id}
        renderRow={row => <li key={row.id}>
          <span className="access__row-main"><EntityLink kind="role" id={row.id} /></span>
          <span className="access__row-why">{HOW[row.how] ?? row.how}</span>
        </li>} />
    </Section>
    <Section title="Held by" job="People hold the permission. A screen or a service is listed when it can call something that needs it.">
      <CallersList callers={data.holders} />
    </Section>
    <RefusalsFor kind="permission" id={data.id} model={model} />
  </>;
}

export default function PermissionPage() {
  const { id } = useParams();
  const resource = useAccessEntity('permission', id);
  return <EntityPage kind="permission" id={id} resource={resource}>
    {(data, model) => <PermissionView data={data} model={model} />}
  </EntityPage>;
}
