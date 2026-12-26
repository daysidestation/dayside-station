import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import EntityPage, { EditSlot, EntityLink, OperationRow, PagedRows, Section } from './EntityPage.jsx';
import { personReason, screenReason, serviceReason } from './CallersList.jsx';
import PersonAccess, { rolesOf, standingOf } from './PersonAccess.jsx';
import ScreenAreas, { areasChange, useScreenAreas } from './ScreenAreas.jsx';
import { placeChange, placeOf } from './Membership.jsx';
import { ReviewDock, lockWord, policyChange } from './ChangeReview.jsx';
import GivenTree from './GivenTree.jsx';
import RefusalsFor from './Refusals.jsx';
import { EntityChanges } from './PolicyHistory.jsx';
import { useNameOf } from './accessShell.js';
import { useAccessModel, useAccessRead } from './useAccessModel.js';
import { apiPathFor } from './accessLinks.js';
import { usePolicyEditing } from './usePolicyEditing.js';
import { useMembership } from './useMembership.js';
import { HEADING, PERSON, PLACE, WORD } from './words.js';

const plural = (count, one, many = one + 's') => `${count.toLocaleString()} ${count === 1 ? one : many}`;
const list = words => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words[0] ?? '');
const GROUPS_PAGE = 24;

/** One app's worth of what a screen or a service can use. Closed until asked for. */
function AppGroup({ serviceId, summary, children }) {
  return <details className="access__group">
    <summary><span className="access__group-name">{serviceId}</span><span className="access__group-count">{summary}</span></summary>
    {children}
  </details>;
}

function OperationGroups({ services, reason }) {
  return <PagedRows rows={services} label="apps" none="Nothing." pageSize={GROUPS_PAGE}
    textOf={group => `${group.serviceId} ${group.operations.map(row => row.operation).join(' ')}`}
    renderList={groups => <div className="access__groups">{groups.map(group => <AppGroup key={group.serviceId} serviceId={group.serviceId}
      summary={plural(group.operations.length, 'API', 'APIs')}>
      <PagedRows rows={group.operations} label="APIs" textOf={row => `${row.operation} ${row.id} ${row.action ?? ''}`}
        renderRow={row => <OperationRow key={`${row.id}:${row.via?.area ?? row.via?.entry ?? ''}`} row={row} reason={reason(row.via)} />} />
    </AppGroup>)}</div>} />;
}

// A person's permissions come grouped by the way they are held (`?sources=branch`); an older server lists each with its own way.
const permissionsOf = data => data.services.flatMap(group => group.permissions
  ?? (group.branches ?? []).flatMap(branch => branch.permissions.map(row => ({ ...row, via: branch.via }))));
const operationsOf = data => data.services.reduce((sum, group) => sum + group.operations.length, 0);

/** What the header says of a person: who they are in two or three words, and what their access comes to. */
export function personHead(data, { membership = null, policy = null, nameOf = () => null } = {}) {
  const place = placeOf(data, membership) ?? data.roles.find(row => row.through === 'membership')?.id ?? null;
  const all = permissionsOf(data);
  const named = id => PLACE[id] ?? policy?.roles?.find(role => role.id === id)?.name ?? nameOf('role', id) ?? id;
  const through = [...new Set(rolesOf(data, policy).filter(row => row.through !== 'idle').map(row => named(row.id)))];
  const comes = `${plural(all.length, 'permission')}${through.length ? `, through ${list(through)}` : ''}.`;
  return {
    states: [data.ageClass, data.signIn ? 'can sign in' : 'no account', place ? PLACE[place] ?? place : null],
    summary: !data.signIn ? 'No account. This person can sign in nowhere, so they can use nothing.'
      : !all.length ? 'Can use nothing: no role or personal setting gives a permission.'
        : data.decidedBy === 'policy' ? `Can use ${comes}` : data.decidedBy === 'profile' ? `From Enforce on: ${comes} Until then the old checks answer.` : PERSON.savedOnly(comes),
  };
}

export function PersonView({ data, model, editing = null, membership = null, edit = false }) {
  const via = new Map(permissionsOf(data).map(row => [row.id, row]));
  const nameOf = useNameOf();
  const through = id => {
    const row = via.get(id);
    if (!row) return null;
    const word = row.via?.kind === 'role' ? nameOf('role', row.via.id) ?? editing?.policy?.roles?.find(role => role.id === row.via.id)?.name ?? row.via.id : row.via?.kind === 'exception' ? 'a personal setting' : row.via?.kind === 'group' ? `group ${row.via.id}` : null;
    return { word, node: personReason(row.via, row.own), also: row.own ? PERSON.ownOnly : null };
  };
  const standing = standingOf(data.decidedBy);
  return <>
    <PersonAccess data={data} model={model} editing={editing} membership={membership} edit={edit} />
    <Section title={HEADING.canUse} count={standing === WORD.fromEnforce ? standing : null}>
      <GivenTree name={`person.${data.id}`} ids={[...via.keys()]} through={through} none="Nothing." />
    </Section>
    <RefusalsFor kind="person" id={data.id} model={model} published={editing?.published?.revision ?? null} />
    <EntityChanges kind="person" id={data.id} history={editing?.policy?.history} />
  </>;
}

export function screenHead(data) {
  const areas = data.areas ?? [];
  return {
    states: [data.paired ? 'paired' : 'not paired', data.paired ? plural(areas.length, 'area') : null],
    summary: !data.paired ? 'Not paired. It can be paired, and opens nothing until it is.'
      : `Can use ${plural(operationsOf(data), 'API', 'APIs')} in ${plural(data.services.length, 'app')}, through ${areas.length ? plural(areas.length, 'area') : 'being paired'}.`,
  };
}

export function ScreenView({ data, model, state = null, edit = false }) {
  return <>
    <Section title={HEADING.arrives} count={state?.areas?.length ?? data.areas.length}>
      {state ? <ScreenAreas state={state} edit={edit} /> : null}
    </Section>
    <Section title={HEADING.canUse} count={data.services.length ? `${plural(operationsOf(data), 'API', 'APIs')} in ${plural(data.services.length, 'app')}` : null}>
      <OperationGroups services={data.services} reason={screenReason} />
      {data.undeclared?.length > 0 && <>
        <h3>Opened, and declared by no contract<span className="access__count">{data.undeclared.length}</span></h3>
        <PagedRows rows={data.undeclared.map(route => ({ route }))} label="routes" textOf={row => row.route} className="access__rows--ids"
          renderRow={row => <li key={row.route}><span className="access__row-main"><span className="access__id">{row.route}</span></span></li>} />
      </>}
    </Section>
    <RefusalsFor kind="screen" id={data.id} model={model} />
    <EntityChanges kind="screen" id={data.id} />
  </>;
}

export function serviceHead(data) {
  return {
    states: [plural(data.calls.length, 'line') + ' on its call list'],
    summary: data.calls.length ? `Can use ${plural(operationsOf(data), 'API', 'APIs')} in ${plural(data.services.length, 'app')}, through its call list.`
      : 'Its call list is empty, so it can use nothing.',
  };
}

export function ServiceView({ data, model }) {
  const topics = [...(data.live?.sends ?? []).map(topic => ({ topic, way: 'sends' })), ...(data.live?.hears ?? []).map(topic => ({ topic, way: 'hears' }))];
  return <>
    <Section title={HEADING.arrives} count={data.calls.length}
      job={<>Its {WORD.callList.toLowerCase()}, which is set in code: <span className="access__id">{data.source ?? 'source not given'}</span></>}>
      <PagedRows rows={data.calls} label="lines" none="Its call list is empty."
        textOf={row => `${row.entry} ${row.operation ?? ''}`}
        renderRow={row => <li key={row.entry}>
          <span className="access__row-main"><span className="access__id">{row.entry}</span>
            {row.conditional && <span className="access__row-note">also checks what is asked for</span>}</span>
          <span className="access__row-why">{row.operation
            ? <>declared as <EntityLink kind="operation" id={row.operation} /></> : 'no declared API matches'}</span>
        </li>} />
      {topics.length > 0 && <>
        <h3>Live topics<span className="access__count">{topics.length}</span></h3>
        <PagedRows rows={topics} label="topics" textOf={row => row.topic} className="access__rows--tally"
          renderRow={row => <li key={`${row.way}:${row.topic}`}>
            <span className="access__row-main"><span className="access__id">{row.topic}</span></span>
            <span className="access__row-why">{row.way}</span>
          </li>} />
      </>}
    </Section>
    <Section title={HEADING.canUse} count={data.services.length ? `${plural(operationsOf(data), 'API', 'APIs')} in ${plural(data.services.length, 'app')}` : null}>
      <OperationGroups services={data.services} reason={serviceReason} />
    </Section>
    <RefusalsFor kind="service" id={data.id} model={model} />
  </>;
}

/**
 * One person, screen or service, in the one skeleton. A person's roles,
 * personal settings and place, and a screen's areas, are edited in place:
 * Edit in the header, the change on the row, the review at the bottom.
 */
export default function PrincipalPage({ kind }) {
  const { id } = useParams();
  const person = kind === 'person', screen = kind === 'screen';
  const resource = useAccessRead(id ? `${apiPathFor({ kind, id })}${person ? '?sources=branch' : ''}` : null, `access ${kind}`);
  const nameOf = useNameOf();
  const [edit, setEdit] = useState(false);
  useEffect(() => { setEdit(false); }, [id]);
  const policyEditing = usePolicyEditing({ enabled: person, onPublished: resource.reload });
  // The household's own list follows a change of place within a few seconds; the policy read shows it in the history.
  const places = useMembership({ enabled: person, onChanged() { resource.reload(); policyEditing.reload(); } });
  // One review at a time on the page: while a change of place is open nothing in the policy starts, and the other way about.
  // Starting either puts the other away, so two reviews are never on screen together.
  const editing = { ...policyEditing, held: policyEditing.held || places.held, review(...args) { places.cancel(); return policyEditing.review(...args); } };
  const membership = { ...places, held: places.held || policyEditing.held, review(...args) { policyEditing.cancel(); return places.review(...args); } };
  // The mode decides whether a screen's pairing record is read at all.
  const mode = useAccessModel().data?.mode ?? null;
  const areas = useScreenAreas({ data: screen ? resource.data : null, mode, onChanged: resource.reload, enabled: screen });
  const policy = person ? policyChange(editing) : { dock: null, done: null };
  const place = person ? placeChange(membership) : { dock: null, done: null };
  const shown = screen ? areasChange(areas) : { dock: place.dock ?? policy.dock, done: place.done ?? policy.done };
  // What can be edited here at all: the policy, when this sign-in may change it; the place, when it is the owner's; a paired screen's areas.
  const can = person ? Boolean(editing.policy && !editing.lock) || Boolean(membership.membership?.canChange) : screen ? Boolean(areas?.can) : false;
  // A publish ends the edit: the page shows what is now so, with the way to undo it.
  const finished = person ? `${editing.published?.revision ?? ''}:${membership.done ? 'place' : ''}` : areas?.notice ? (areas.notice.done ? 'areas' : `failed:${areas.notice.text}`) : '';
  useEffect(() => { if (finished && finished !== ':') setEdit(false); }, [finished]);
  const leave = () => { setEdit(false); if (person) { editing.cancel(); membership.cancel(); } else areas?.cancel(); };
  const slot = (data) => <EditSlot can={can} on={edit} done={shown.done} busy={Boolean(shown.dock)}
    onEdit={() => { setEdit(true); if (screen) areas.start(); }} onCancel={leave}
    reason={kind === 'service' ? WORD.setInCode : person ? lockWord(editing.lock) : !data.paired ? 'Not paired' : areas?.lock ? 'Read only here' : null} />;
  return <EntityPage kind={kind} id={id} resource={resource} published={editing.published?.revision ?? null}
    dock={<ReviewDock change={shown.dock} />}
    head={data => ({ ...(person ? personHead(data, { membership, policy: editing.policy, nameOf })
      : screen ? screenHead(areas?.areas ? { ...data, areas: areas.areas } : data) : serviceHead(data)), edit: slot(data) })}>
    {(data, model) => (person ? <PersonView data={data} model={model} editing={editing} membership={membership} edit={edit} />
      : screen ? <ScreenView data={data} model={model} state={areas} edit={edit} />
        : <ServiceView data={data} model={model} />)}
  </EntityPage>;
}
