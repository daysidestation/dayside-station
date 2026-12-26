import React from 'react';
import { EntityLink, PagedRows } from './EntityPage.jsx';
import { PERSON, KIND, areaLevel } from './words.js';

/** Why a person holds it: a role, a personal grant, or a grant made to a group. */
export function personReason(via, own) {
  const tail = own ? <span className="access__row-extra">their own records only</span> : null;
  // A role may hold it by a pattern, and may have it from a parent role: either is said when the server says it, neither needs the other.
  if (via?.kind === 'role') return <>through role <EntityLink kind="role" id={via.id} />
    {via.from && via.from !== via.id && <span className="access__row-extra">{PERSON.fromParent} <EntityLink kind="role" id={via.from} /></span>}
    {via.pattern && <span className="access__row-extra">{PERSON.byPattern} <span className="access__id">{via.pattern}</span></span>}{tail}</>;
  if (via?.kind === 'exception') return <>through a personal setting <span className="access__id">{via.id}</span>{tail}</>;
  if (via?.kind === 'group') return <>through the group <span className="access__id">{via.id}</span>{tail}</>;
  return <>reason not given{tail}</>;
}

/** Why a shared screen can: the area chosen when it was paired. */
export function screenReason(via) {
  if (!via || via.area === 'any') return 'through being paired';
  return <>through area <span className="access__id">{via.area}</span> ({areaLevel(via.kind === 'act')})</>;
}

/** Why a background service can: an entry in its call list, which is in code. */
export function serviceReason(via) {
  return <>through its call list, <span className="access__id">{via?.entry ?? 'not given'}</span>
    {via?.conditional && <span className="access__row-extra">the line also checks what is asked for</span>}</>;
}

const GROUPS = [
  { key: 'people', kind: 'person', title: KIND.person.many, label: 'people', reason: row => personReason(row.via, row.own) },
  { key: 'screens', kind: 'screen', title: KIND.screen.many, label: 'screens', reason: row => screenReason(row.via) },
  { key: 'services', kind: 'service', title: KIND.service.many, label: 'services', reason: row => serviceReason(row.via) },
];

const andList = words => (words.length > 1 ? `${words.slice(0, -1).join(', ')} or ${words.at(-1)}` : words[0]);

/**
 * Who can use an API, or who has a permission: people, screens and services,
 * in that order, each row with its own reason. The kinds with nobody are said
 * once, in one line, and take no heading.
 */
export default function CallersList({ callers, only = null }) {
  const groups = GROUPS.filter(group => !only || only.includes(group.key)).map(group => ({ ...group, rows: callers?.[group.key] ?? [] }));
  const empty = groups.filter(group => !group.rows.length);
  return <div className="access__callers">
    {groups.filter(group => group.rows.length).map(group => <div key={group.key} className="access__callers-group" role="group" aria-label={group.title}>
      <h3>{group.title}<span className="access__count">{group.rows.length}</span></h3>
      <PagedRows rows={group.rows} label={group.label}
        textOf={row => `${row.id} ${row.via?.id ?? ''} ${row.via?.area ?? ''} ${row.via?.entry ?? ''}`}
        renderRow={row => <li key={`${row.id}:${row.via?.kind ?? ''}:${row.via?.id ?? row.via?.area ?? row.via?.entry ?? ''}`}>
          <span className="access__row-main"><EntityLink kind={group.kind} id={row.id} /></span>
          <span className="access__row-why">{group.reason(row)}</span>
        </li>} />
    </div>)}
    {empty.length > 0 && <p className="access__none">{empty.length === groups.length ? 'Nobody can use it: no' : 'No'} {andList(empty.map(group => group.label))} can use it.</p>}
  </div>;
}
