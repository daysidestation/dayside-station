import React from 'react';
import { EntityLink, PagedRows } from './EntityPage.jsx';
import { PERSON, KIND, WHO, areaLevel } from './words.js';
import { reasonText } from './useAccessModel.js';

/** Why a person holds it: a role, a personal grant, or a grant made to a group. */
export function personReason(via, own) {
  const tail = own ? <span className="access__row-extra">{PERSON.ownOnly}</span> : null;
  // A role may hold it by a pattern, and may have it from a parent role: either is said when the server says it, neither needs the other.
  // The two roles stand together, so that on a phone they can share a line with what follows right under them.
  if (via?.kind === 'role') return <><span className="access__row-ways">{PERSON.throughRole} <EntityLink kind="role" id={via.id} />
    {via.from && via.from !== via.id && <span className="access__row-extra">{PERSON.fromParent} <EntityLink kind="role" id={via.from} /></span>}</span>
    {via.pattern && <span className="access__row-extra">{PERSON.byPattern} <span className="access__id">{via.pattern}</span></span>}{tail}</>;
  if (via?.kind === 'exception') return <>{WHO.throughSetting} <span className="access__id">{via.id}</span>{tail}</>;
  if (via?.kind === 'group') return <>{PERSON.throughGroup} <span className="access__id">{via.id}</span>{tail}</>;
  return <>{WHO.notSaid}{tail}</>;
}

/** Why a shared screen can: the area chosen when it was paired. */
export function screenReason(via) {
  if (!via || via.area === 'any') return WHO.throughPairing;
  return <>{WHO.throughArea} <span className="access__id">{via.area}</span> ({areaLevel(via.kind === 'act')})</>;
}

/** Why a background service can: an entry in its call list, which is in code. */
export function serviceReason(via) {
  return <>{WHO.throughCallList} <span className="access__id">{via?.entry ?? WHO.notGiven}</span>
    {via?.conditional && <span className="access__row-extra">{WHO.alsoChecks}</span>}</>;
}

const GROUPS = [
  { key: 'people', kind: 'person', title: KIND.person.many, label: WHO.listed.people, reason: row => personReason(row.via, row.own) },
  { key: 'screens', kind: 'screen', title: KIND.screen.many, label: WHO.listed.screens, reason: row => screenReason(row.via) },
  { key: 'services', kind: 'service', title: KIND.service.many, label: WHO.listed.services, reason: row => serviceReason(row.via) },
];

/**
 * Who can use an API, or who has a permission: people, screens and services,
 * in that order, each row with its own reason. The kinds with nobody are said
 * once, in one line, and take no heading.
 */
export default function CallersList({ callers, only = null, holderReasons }) {
  const groups = GROUPS.filter(group => !only || only.includes(group.key)).map(group => ({ ...group, rows: callers?.[group.key] ?? [] }));
  // The detail endpoint returns empty arrays even when the matching outline
  // could not count a roster. Only a known empty list can support "nobody".
  const unknown = groups.filter(group => holderReasons?.[group.key]);
  const empty = groups.filter(group => !group.rows.length && !holderReasons?.[group.key]);
  return <div className="access__callers">
    {groups.filter(group => group.rows.length).map(group => <div key={group.key} className="access__callers-group" role="group" aria-label={group.title}>
      <h3>{group.title}<span className="access__count">{group.rows.length}</span></h3>
      <PagedRows rows={group.rows} label={group.label}
        textOf={row => `${row.id} ${row.via?.id ?? ''} ${row.via?.area ?? ''} ${row.via?.entry ?? ''}`}
        renderRow={row => <li key={[row.id, row.via?.kind ?? '', row.via?.id ?? row.via?.area ?? row.via?.entry ?? ''].join(':')}>
          <span className="access__row-main"><EntityLink kind={group.kind} id={row.id} /></span>
          <span className="access__row-why">{group.reason(row)}</span>
        </li>} />
    </div>)}
    {unknown.map(group => <p key={group.key} className="access__row-note">
      {WHO.unavailable(group.title, reasonText(holderReasons[group.key]))}
    </p>)}
    {empty.length > 0 && <p className="access__none">{WHO.nobody(empty.map(group => group.label), empty.length === groups.length)}</p>}
  </div>;
}
