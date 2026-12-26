import React from 'react';
import { Link, useParams } from 'react-router-dom';
import EntityPage, { EntityLink, Facts, OperationRow, PagedRows, Section } from './EntityPage.jsx';
import { personReason, screenReason, serviceReason } from './CallersList.jsx';
import { useAccessEntity } from './useAccessModel.js';

const THROUGH = {
  membership: 'as a household member with this role',
  assignment: 'by an assignment in the access policy',
};
const plural = (count, one, many = one + 's') => `${count.toLocaleString()} ${count === 1 ? one : many}`;

/** One service's worth of what a principal can do. Closed until asked for. */
function ServiceGroup({ serviceId, summary, children }) {
  return <details className="access__group">
    <summary><span className="access__group-name">{serviceId}</span><span className="access__group-count">{summary}</span></summary>
    {children}
  </details>;
}

/** Which rules decide for a person today, in the mode the station is in. */
export function decidesLine(mode) {
  if (mode === 'enforce') return 'The roles and personal grants below decide what this person can do.';
  if (mode === 'warn') return 'Today\u2019s checks still decide, using the Assigned Roles on this person\u2019s profile. The roles and grants below are what warnings judge by.';
  if (mode === 'off') return 'Today\u2019s checks decide, using the Assigned Roles on this person\u2019s profile. The roles and grants below are not used until warnings are on.';
  return null;
}

export function PersonView({ data, model }) {
  return <>
    <Facts rows={[
      ['Sign-in', data.signIn ? 'Has an account and can sign in.' : 'No account. This person can sign in nowhere, so they hold nothing.'],
      ['Age class', data.ageClass],
    ]} />
    <Section title="How this person gets access" job="A person gets access through roles and personal grants in the access policy.">
      <p className="access__decides">{decidesLine(model?.mode) ?? 'The mode could not be read, so it is not known which rules decide today.'} <Link to="/admin/household/members">Profiles are on the Members page.</Link></p>
      <h3>Roles<span className="access__count">{data.roles.length}</span></h3>
      <PagedRows rows={data.roles} label="roles" none="none" textOf={row => row.id}
        renderRow={row => <li key={`${row.id}:${row.through}`}>
          <span className="access__row-main"><EntityLink kind="role" id={row.id} /></span>
          <span className="access__row-why">{THROUGH[row.through] ?? row.through}</span>
        </li>} />
      <h3>Personal grants<span className="access__count">{data.exceptions.length}</span></h3>
      <PagedRows rows={data.exceptions} label="grants" none="none" textOf={row => `${row.permission} ${row.effect} ${row.id}`}
        renderRow={row => <li key={row.id}>
          <span className="access__row-main"><EntityLink kind="permission" id={row.permission} /></span>
          <span className="access__row-why">{row.effect === 'deny' ? 'denied' : 'allowed'} by grant <span className="access__id">{row.id}</span></span>
        </li>} />
    </Section>
    <Section title="What this person can do" count={data.services.length ? plural(data.services.length, 'service') : null}
      job="Permissions held, by service. Open a service to see each permission and why it is held.">
      {!data.services.length && <p className="access__none">Nothing.</p>}
      {data.services.map(group => <ServiceGroup key={group.serviceId} serviceId={group.serviceId}
        summary={`${plural(group.permissions.length, 'permission')}, ${plural(group.operations, 'operation')}`}>
        <PagedRows rows={group.permissions} label="permissions" textOf={row => `${row.id} ${row.via?.id ?? ''}`}
          renderRow={row => <li key={row.id}>
            <span className="access__row-main"><EntityLink kind="permission" id={row.id} /></span>
            <span className="access__row-why">{personReason(row.via, row.own)}</span>
          </li>} />
      </ServiceGroup>)}
    </Section>
  </>;
}

function OperationGroups({ services, reason }) {
  if (!services.length) return <p className="access__none">Nothing.</p>;
  return services.map(group => <ServiceGroup key={group.serviceId} serviceId={group.serviceId}
    summary={plural(group.operations.length, 'operation')}>
    <PagedRows rows={group.operations} label="operations" textOf={row => `${row.operation} ${row.id} ${row.action ?? ''}`}
      renderRow={row => <OperationRow key={`${row.id}:${row.via?.area ?? row.via?.entry ?? ''}`} row={row} reason={reason(row.via)} />} />
  </ServiceGroup>);
}

export function ScreenView({ data }) {
  return <>
    <Facts rows={[
      ['Label', data.label && data.label !== data.id ? data.label : null],
      ['Paired', data.paired ? 'Yes' : 'Not paired. It can be paired, and opens nothing until it is.'],
    ]} />
    <Section title="How this screen gets access" count={data.areas.length}
      job="A shared screen gets access through the areas chosen when it was paired. It never holds a role.">
      <PagedRows rows={data.areas} label="areas" none={data.paired ? 'No areas. It opens only what every paired screen opens.' : 'none'}
        textOf={row => row.id}
        renderRow={row => <li key={row.id}>
          <span className="access__row-main"><span className="access__id">{row.id}</span></span>
          <span className="access__row-why">{row.act ? 'may view and act' : 'may view'}</span>
        </li>} />
      <p className="access__decides">Areas are set by pairing the screen again. <Link to={`/admin/household/devices/${encodeURIComponent(data.id)}`}>Open this device</Link></p>
    </Section>
    <Section title="What this screen can do" count={data.services.length ? plural(data.services.length, 'service') : null}
      job="The APIs its areas open, by service, each with the area that opens it.">
      <OperationGroups services={data.services} reason={screenReason} />
    </Section>
    {data.undeclared?.length > 0 && <Section title="Opened but not declared" count={data.undeclared.length}
      job="Routes its areas open that no contract declares, so they have no page here.">
      <PagedRows rows={data.undeclared.map(route => ({ route }))} label="routes" textOf={row => row.route}
        renderRow={row => <li key={row.route}><span className="access__row-main"><span className="access__id">{row.route}</span></span></li>} />
    </Section>}
  </>;
}

export function ServiceView({ data }) {
  const topics = [...(data.live?.sends ?? []).map(topic => ({ topic, way: 'sends' })), ...(data.live?.hears ?? []).map(topic => ({ topic, way: 'hears' }))];
  return <>
    <Facts rows={[
      ['Name', data.label && data.label !== data.id ? data.label : null],
      ['Editable', <>No. This list is set in code: <span className="access__id">{data.source ?? 'source not given'}</span></>],
    ]} />
    <Section title="How this service gets access" count={data.calls.length}
      job="A background service gets access through its call list. It never holds a role, and the list cannot be changed in Admin.">
      <PagedRows rows={data.calls} label="entries" none="Its call list is empty."
        textOf={row => `${row.entry} ${row.operation ?? ''}`}
        renderRow={row => <li key={row.entry}>
          <span className="access__row-main"><span className="access__id">{row.entry}</span>
            {row.conditional && <span className="access__row-note">also checks what is asked for</span>}</span>
          <span className="access__row-why">{row.operation
            ? <>declared as <EntityLink kind="operation" id={row.operation} /></> : 'no declared operation matches'}</span>
        </li>} />
    </Section>
    {topics.length > 0 && <Section title="Live topics" count={topics.length} job="What it sends and hears over live connections.">
      <PagedRows rows={topics} label="topics" textOf={row => row.topic}
        renderRow={row => <li key={`${row.way}:${row.topic}`}>
          <span className="access__row-main"><span className="access__id">{row.topic}</span></span>
          <span className="access__row-why">{row.way}</span>
        </li>} />
    </Section>}
    <Section title="What this service can do" count={data.services.length ? plural(data.services.length, 'service') : null}
      job="The declared APIs its call list reaches, by service, each with the entry that reaches it.">
      <OperationGroups services={data.services} reason={serviceReason} />
    </Section>
  </>;
}

const VIEWS = { person: PersonView, screen: ScreenView, service: ServiceView };

/** One person, shared screen or background service, each in its own terms. */
export default function PrincipalPage({ kind }) {
  const { id } = useParams();
  const resource = useAccessEntity(kind, id);
  const View = VIEWS[kind];
  return <EntityPage kind={kind} id={id} resource={resource}>
    {(data, model) => <View data={data} model={model} />}
  </EntityPage>;
}
