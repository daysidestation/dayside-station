import React from 'react';
import { EntityLink, PagedRows } from './EntityPage.jsx';

/** Why a person holds it: a role, a personal grant, or a grant made to a group. */
export function personReason(via, own) {
  const tail = own ? <span className="access__row-extra">their own records only</span> : null;
  if (via?.kind === 'role') return <>through role <EntityLink kind="role" id={via.id} />{tail}</>;
  if (via?.kind === 'exception') return <>through a personal grant <span className="access__id">{via.id}</span>{tail}</>;
  if (via?.kind === 'group') return <>through a grant to group <span className="access__id">{via.id}</span>{tail}</>;
  return <>reason not given{tail}</>;
}

/** Why a shared screen can: the area chosen when it was paired. */
export function screenReason(via) {
  if (!via || via.area === 'any') return 'open to every paired screen';
  return <>through area <span className="access__id">{via.area}</span> ({via.kind === 'act' ? 'may act' : 'may view'})</>;
}

/** Why a background service can: an entry in its call list, which is in code. */
export function serviceReason(via) {
  return <>through call-list entry <span className="access__id">{via?.entry ?? 'not given'}</span>
    {via?.conditional && <span className="access__row-extra">the entry also checks what is asked for</span>}</>;
}

const GROUPS = [
  { key: 'people', kind: 'person', title: 'People', label: 'people', reason: row => personReason(row.via, row.own) },
  { key: 'screens', kind: 'screen', title: 'Shared screens', label: 'screens', reason: row => screenReason(row.via) },
  { key: 'services', kind: 'service', title: 'Background services', label: 'services', reason: row => serviceReason(row.via) },
];

/**
 * Who can call an operation, or who holds a permission: people, shared
 * screens and background services, kept apart, each row with its own reason.
 */
export default function CallersList({ callers, only = null }) {
  return <div className="access__callers">
    {GROUPS.filter(group => !only || only.includes(group.key)).map(group => {
      const rows = callers?.[group.key] ?? [];
      return <div key={group.key} className="access__callers-group" role="group" aria-label={group.title}>
        <h3>{group.title}<span className="access__count">{rows.length}</span></h3>
        <PagedRows rows={rows} label={group.label} none="none"
          textOf={row => `${row.id} ${row.via?.id ?? ''} ${row.via?.area ?? ''} ${row.via?.entry ?? ''}`}
          renderRow={row => <li key={`${row.id}:${row.via?.kind ?? ''}:${row.via?.id ?? row.via?.area ?? row.via?.entry ?? ''}`}>
            <span className="access__row-main"><EntityLink kind={group.kind} id={row.id} /></span>
            <span className="access__row-why">{group.reason(row)}</span>
          </li>} />
      </div>;
    })}
  </div>;
}
