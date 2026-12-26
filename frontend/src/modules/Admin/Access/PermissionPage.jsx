import React from 'react';
import { useParams } from 'react-router-dom';
import EntityPage, { EditSlot, EntityLink, OperationRow, PagedRows, Section } from './EntityPage.jsx';
import { EntityChanges } from './PolicyHistory.jsx';
import CallersList from './CallersList.jsx';
import RefusalsFor from './Refusals.jsx';
import { HEADING, WORD } from './words.js';
import { useAccessEntity } from './useAccessModel.js';

const HOW = {
  direct: 'by name',
  default: 'by default',
  inherited: 'from a parent role',
};

const count = (n, one, many = one + 's') => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export function permissionHead(data) {
  const people = data.holders?.people?.length ?? 0;
  return {
    states: [data.serviceId, data.effects?.length ? data.effects.join(', ') : null, data.sensitive ? 'sensitive' : null, data.scope && data.scope !== 'household' ? `${data.scope} scope` : null,
      data.path && data.path !== data.id ? <>path <span className="access__id">{data.path}</span></> : null],
    summary: `Opens ${count(data.operations.length, 'API or view', 'APIs and views')}. ${people ? `${count(people, 'person', 'people')} can use it` : 'Nobody has it'}${
      data.sensitive ? '; no role has it by default.' : '.'}`,
  };
}

export function PermissionView({ data, model }) {
  const defaults = new Set(data.defaultRoles ?? []);
  return <>
    <Section title={HEADING.opens} count={data.operations.length}>
      <PagedRows rows={data.operations} label="APIs and views" none="Nothing asks for this permission."
        textOf={row => `${row.operation} ${row.id} ${row.channel}`}
        renderRow={row => <OperationRow key={row.id} row={row} />} />
    </Section>
    <Section title={HEADING.rolesGive} count={data.roles.length}>
      <PagedRows rows={data.roles} label="roles" none="No role gives it. It reaches a person only through a personal setting."
        textOf={row => row.id}
        renderRow={row => <li key={row.id}>
          <span className="access__row-main"><EntityLink kind="role" id={row.id} /></span>
          <span className="access__row-why">{row.pattern ? <>through <span className="access__id">{row.pattern}</span></> : HOW[row.how] ?? row.how}
            {defaults.has(row.id) && row.how !== 'default' && <span className="access__row-extra">also its default</span>}</span>
        </li>} />
    </Section>
    <Section title={HEADING.whoCanUse}>
      <CallersList callers={data.holders} />
    </Section>
    <RefusalsFor kind="permission" id={data.id} model={model} />
    <EntityChanges kind="permission" id={data.id} />
  </>;
}

export default function PermissionPage() {
  const { id } = useParams();
  const resource = useAccessEntity('permission', id);
  return <EntityPage kind="permission" id={id} resource={resource}
    head={data => ({ ...permissionHead(data), edit: <EditSlot reason={WORD.setInCode} /> })}>
    {(data, model) => <PermissionView data={data} model={model} />}
  </EntityPage>;
}
