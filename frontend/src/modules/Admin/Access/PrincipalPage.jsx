import React from 'react';
import { useParams } from 'react-router-dom';
import EntityPage, { EntityLink, Facts, OperationRow, PagedRows, Section } from './EntityPage.jsx';
import { personReason, screenReason, serviceReason } from './CallersList.jsx';
import PersonAccess from './PersonAccess.jsx';
import ScreenAreas from './ScreenAreas.jsx';
import Membership from './Membership.jsx';
import RefusalsFor from './Refusals.jsx';
import { useAccessEntity } from './useAccessModel.js';
import { usePolicyEditing } from './usePolicyEditing.js';
import { useMembership } from './useMembership.js';

const plural = (count, one, many = one + 's') => `${count.toLocaleString()} ${count === 1 ? one : many}`;
// Services are listed three to a line on a wide page: eight lines of them, then the filter and the next page.
const GROUPS_PAGE = 24;

/** One service's worth of what a principal can do. Closed until asked for. */
function ServiceGroup({ serviceId, summary, children }) {
  return <details className="access__group">
    <summary><span className="access__group-name">{serviceId}</span><span className="access__group-count">{summary}</span></summary>
    {children}
  </details>;
}

export function PersonView({ data, model, editing = null, membership = null }) {
  return <>
    <Facts rows={[
      ['Sign-in', data.signIn ? 'Has an account and can sign in.' : 'No account. This person can sign in nowhere, so they hold nothing.'],
      ['Age class', data.ageClass],
    ]} />
    <Membership data={data} editing={membership} />
    <PersonAccess data={data} model={model} editing={editing} membership={membership?.membership ?? null} />
    <RefusalsFor kind="person" id={data.id} model={model} published={editing?.published?.revision ?? null} />
    <Section title="What this person can do" count={data.services.length ? plural(data.services.length, 'service') : null}
      job="Permissions held, by service. Open a service to see each permission and why it is held.">
      <PagedRows rows={data.services} label="services" none="Nothing." pageSize={GROUPS_PAGE}
        textOf={group => `${group.serviceId} ${group.permissions.map(row => row.id).join(' ')}`}
        renderList={groups => <div className="access__groups">{groups.map(group => <ServiceGroup key={group.serviceId} serviceId={group.serviceId}
          summary={`${plural(group.permissions.length, 'permission')}, ${plural(group.operations, 'operation')}`}>
          <PagedRows rows={group.permissions} label="permissions" className="access__rows--cols" textOf={row => `${row.id} ${row.via?.id ?? ''}`}
            renderRow={row => <li key={row.id}>
              <span className="access__row-main"><EntityLink kind="permission" id={row.id} /></span>
              <span className="access__row-why">{personReason(row.via, row.own)}</span>
            </li>} />
        </ServiceGroup>)}</div>} />
    </Section>
  </>;
}

function OperationGroups({ services, reason }) {
  return <PagedRows rows={services} label="services" none="Nothing." pageSize={GROUPS_PAGE}
    textOf={group => `${group.serviceId} ${group.operations.map(row => row.operation).join(' ')}`}
    renderList={groups => <div className="access__groups">{groups.map(group => <ServiceGroup key={group.serviceId} serviceId={group.serviceId}
      summary={plural(group.operations.length, 'operation')}>
      <PagedRows rows={group.operations} label="operations" textOf={row => `${row.operation} ${row.id} ${row.action ?? ''}`}
        renderRow={row => <OperationRow key={`${row.id}:${row.via?.area ?? row.via?.entry ?? ''}`} row={row} reason={reason(row.via)} />} />
    </ServiceGroup>)}</div>} />;
}

export function ScreenView({ data, model, onChanged = null }) {
  return <>
    <Facts rows={[
      ['Label', data.label && data.label !== data.id ? data.label : null],
      ['Paired', data.paired ? 'Yes' : 'Not paired. It can be paired, and opens nothing until it is.'],
    ]} />
    <Section title="How this screen gets access" count={data.areas.length} width="half"
      job="A shared screen gets access through its areas, kept in its pairing record. It never holds a role.">
      <ScreenAreas data={data} model={model} onChanged={onChanged} />
    </Section>
    <Section title="What this screen can do" count={data.services.length ? plural(data.services.length, 'service') : null} width="half"
      job="The APIs its areas open, by service, each with the area that opens it.">
      <OperationGroups services={data.services} reason={screenReason} />
    </Section>
    <RefusalsFor kind="screen" id={data.id} model={model} />
    {data.undeclared?.length > 0 && <Section title="Opened but not declared" count={data.undeclared.length}
      job="Routes its areas open that no contract declares, so they have no page here.">
      <PagedRows rows={data.undeclared.map(route => ({ route }))} label="routes" textOf={row => row.route}
        renderRow={row => <li key={row.route}><span className="access__row-main"><span className="access__id">{row.route}</span></span></li>} />
    </Section>}
  </>;
}

export function ServiceView({ data, model }) {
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
    <RefusalsFor kind="service" id={data.id} model={model} />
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

/** One person, shared screen or background service, each in its own terms. A person's policy and a screen's areas are edited on their page. */
export default function PrincipalPage({ kind }) {
  const { id } = useParams();
  const resource = useAccessEntity(kind, id);
  const editing = usePolicyEditing({ enabled: kind === 'person', onPublished: resource.reload });
  // The member list the server keeps for a few seconds follows a change of place; the policy read shows it in the history.
  const membership = useMembership({ enabled: kind === 'person', onChanged() { resource.reload(); editing.reload(); } });
  const View = VIEWS[kind];
  return <EntityPage kind={kind} id={id} resource={resource} published={editing.published?.revision ?? null}>
    {(data, model) => <View data={data} model={model} {...(kind === 'person' ? { editing, membership } : kind === 'screen' ? { onChanged: resource.reload } : {})} />}
  </EntityPage>;
}
