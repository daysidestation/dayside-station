import React from 'react';
import { useParams } from 'react-router-dom';
import EntityPage, { EditSlot, EntityLink, OperationRow, PagedRows, Section } from './EntityPage.jsx';
import { EntityChanges } from './PolicyHistory.jsx';
import CallersList from './CallersList.jsx';
import RefusalsFor from './Refusals.jsx';
import { ACTIONS, COMMON, HEADING, PERMISSION_PAGE, TREE, WORD } from './words.js';
import { useAccessEntity } from './useAccessModel.js';
import { useNameOf } from './accessShell.js';

const HOW = PERMISSION_PAGE.how;

export function permissionHead(data, nameOf = () => null) {
  const people = data.holders?.people?.length ?? 0;
  return {
    states: [data.serviceId, data.effects?.length ? data.effects.join(', ') : null, data.sensitive ? TREE.sensitiveWord : null, data.scope && data.scope !== 'household' ? PERMISSION_PAGE.scope(data.scope) : null,
      data.path && data.path !== data.id ? <>{PERMISSION_PAGE.path} <span className="access__id">{data.path}</span></> : null],
    summary: PERMISSION_PAGE.summary(data.operations.length, people, (data.roles ?? []).map(row => nameOf('role', row.id) ?? row.id)),
  };
}

export function PermissionView({ data, model }) {
  const defaults = new Set(data.defaultRoles ?? []);
  return <>
    <Section title={HEADING.opens} count={data.operations.length}>
      <PagedRows rows={data.operations} label={PERMISSION_PAGE.opens} none={PERMISSION_PAGE.nothingAsks}
        textOf={row => `${row.operation} ${row.id} ${row.channel}`}
        renderRow={row => <OperationRow key={row.id} row={row} />} />
    </Section>
    {data.alsoNeededFor?.length > 0 && <Section title={HEADING.alsoNeededFor} count={data.alsoNeededFor.length}>
      <PagedRows rows={data.alsoNeededFor} label={HEADING.alsoNeededFor}
        textOf={row => `${row.operation} ${row.id} ${row.channel} ${row.action}`}
        renderRow={row => <OperationRow key={row.id} row={row} showPermission repeated={row.id.includes('~')}
          reason={row.additionalActionConditions?.[data.id] && <>
            {ACTIONS.alsoWhen[row.additionalActionConditions[data.id]]} {data.label || data.id}
          </>} />} />
    </Section>}
    <Section title={HEADING.rolesGive} count={data.roles.length}>
      {Array.isArray(data.defaultRoles) && <p>{PERMISSION_PAGE.defaults(data.defaultRoles)}</p>}
      <PagedRows rows={data.roles} label={PERMISSION_PAGE.roles} none={PERMISSION_PAGE.noRole}
        textOf={row => row.id}
        renderRow={row => <li key={row.id}>
          <span className="access__row-main"><EntityLink kind="role" id={row.id} /></span>
          <span className="access__row-why">{row.pattern ? <>{COMMON.through} <span className="access__id">{row.pattern}</span></> : HOW[row.how] ?? row.how}
            {defaults.has(row.id) && row.how !== 'default' && <span className="access__row-extra">{PERMISSION_PAGE.alsoDefault}</span>}</span>
        </li>} />
    </Section>
    <PermissionRecords data={data} model={model} />
  </>;
}

export function PermissionRecords({ data, model, holderReasons }) {
  return <>
    <Section title={HEADING.whoCanUse}>
      <CallersList holderReasons={holderReasons} callers={data.holders} />
    </Section>
    <RefusalsFor kind="permission" id={data.id} model={model} />
    <EntityChanges kind="permission" id={data.id} />
  </>;
}

export default function PermissionPage() {
  const { id } = useParams();
  const resource = useAccessEntity('permission', id);
  const nameOf = useNameOf();
  return <EntityPage kind="permission" id={id} resource={resource}
    head={data => ({ ...permissionHead(data, nameOf), edit: <EditSlot reason={WORD.setInCode} /> })}>
    {(data, model) => <PermissionView data={data} model={model} />}
  </EntityPage>;
}
