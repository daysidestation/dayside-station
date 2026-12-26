import React from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@mantine/core';
import { LoadingState } from '@/lib/ui';
import { ACCESS_API, HISTORY_PATH } from './accessLinks.js';
import { AccessProblem, EditSlot, EntityLink, PagedRows, Section } from './EntityPage.jsx';
import { EditingLock, ReviewDock, policyChange } from './ChangeReview.jsx';
import { HEADING, VERB } from './words.js';
import { useAccessModel, useAccessRead } from './useAccessModel.js';
import { usePolicyEditing } from './usePolicyEditing.js';
import './Access.scss';

const SHOWN = 4;
const NOTES = {
  'seeded from profiles and declared defaults': 'Saved when Warn was switched on, from the member profiles and each permission’s default roles.',
};
export const whenSaved = at => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const people = count => `${count.toLocaleString()} ${count === 1 ? 'person' : 'people'}`;

/** What one saved revision was, from what the history records about it. */
export function describeRevision(row) {
  if (row.kind === 'membership') {
    const what = row.change === 'handover' ? `Ownership handed over from ${row.actor} to ${row.person}`
      : `${row.person} made ${row.to === 'admin' ? 'an administrator' : 'a member'} by ${row.actor}`;
    if (row.failed) return `${what}: started, and not made. Nothing changed.`;
    if (row.incomplete) return `${what}. It did not finish cleanly: open both people and check their place.`;
    return `${what}.`;
  }
  if (row.kind !== 'published') return 'A change was authorized here. No revision was recorded with it.';
  if (row.sourceRevision !== undefined) return `Restored revision ${row.sourceRevision}.`;
  if (row.note) return NOTES[row.note] ?? row.note;
  return row.affectedCount ? `Changed access for ${people(row.affectedCount)}.` : 'Changed the policy. Nobody’s access changed.';
}

/** Newest first. A revision that is not the current one can be gone back to. */
export function HistoryRows({ editing }) {
  const { policy } = editing;
  // By when it was made: a change of membership has no revision of the policy to be placed by.
  const rows = [...(policy.history ?? [])].sort((a, b) => b.at - a.at || (b.newRevision ?? b.revision ?? 0) - (a.newRevision ?? a.revision ?? 0));
  return <PagedRows rows={rows} label="revisions" none="No revision has been saved yet."
    textOf={row => `${row.newRevision ?? row.revision} ${describeRevision(row)} ${(row.actions ?? []).join(' ')}`}
    renderRow={row => {
      const number = row.kind === 'published' ? row.newRevision : row.revision;
      const current = row.kind === 'published' && number === policy.revision;
      const actions = row.actions ?? [];
      return <li key={row.receipt}>
        <span className="access__row-main">
          <span className="access__revision">{row.kind === 'membership' ? 'Place' : `Revision ${number}`}</span>
          <span className="access__row-note">{whenSaved(row.at)}</span>
          {current && <em className="access__flag">current</em>}
        </span>
        <span className="access__row-why">{describeRevision(row)}
          {actions.length > 0 && <span className="access__history-actions">
            {actions.slice(0, SHOWN).map(id => <EntityLink key={id} kind="permission" id={id} />)}
            {actions.length > SHOWN && <span className="access__row-note">and {(actions.length - SHOWN).toLocaleString()} more</span>}
          </span>}
        </span>
        {row.kind === 'published' && !current
          ? <Button size="compact-xs" variant="subtle" color="gray" disabled={Boolean(editing.lock) || editing.held}
            onClick={() => editing.review({ kind: 'restore', sourceRevision: number })}>{VERB.restore}</Button>
          : <span />}
      </li>;
    }} />;
}

/** The rows of the history that are about one entity, as far as the history records it. */
export function changesFor(kind, id, history = [], { permission = null } = {}) {
  const about = kind === 'person' ? row => row.kind === 'membership' && (row.person === id || row.actor === id && row.change === 'handover')
    : kind === 'permission' ? row => (row.actions ?? []).includes(id)
      : kind === 'operation' && permission ? row => (row.actions ?? []).includes(permission) : () => false;
  return [...history].filter(about).sort((a, b) => b.at - a.at);
}

const CANNOT_TELL = {
  person: 'The history records a change of place by person, and a revision of the policy by how many people it changed, not who.',
  role: 'The history does not record which roles a revision changed.',
  screen: 'A screen’s areas are kept in its pairing record, which keeps no history.',
  service: 'A service’s call list is set in code, so it changes with a release.',
};
const CHANGES_SHOWN = 5;

/**
 * "Changes", the last part of every entity page: the saved changes that touched
 * this entity, newest first, where the history says so; and the way to all of it.
 */
export function EntityChanges({ kind, id, history = undefined, permission = null }) {
  // Pages without an editor read the history for themselves; one that has it passes it in.
  const own = useAccessRead(history === undefined && (kind === 'permission' || kind === 'operation') ? ACCESS_API : null, 'access policy');
  const rows = changesFor(kind, id, history ?? own.data?.history ?? [], { permission });
  const none = kind === 'permission' || kind === 'operation' ? 'No saved revision has changed who can use this.'
    : kind === 'person' ? 'No change of place is recorded for this person.' : null;
  return <Section title={HEADING.changes} aside={<Link className="access__section-link" to={HISTORY_PATH}>History</Link>}>
    {rows.length > 0 && <ul className="access__rows access__rows--changes">{rows.slice(0, CHANGES_SHOWN).map(row => <li key={row.receipt}>
      <span className="access__row-main"><span className="access__revision">{row.kind === 'membership' ? 'Place' : `Revision ${row.newRevision ?? row.revision}`}</span>
        <span className="access__row-note">{whenSaved(row.at)}</span></span>
      <span className="access__row-why">{describeRevision(row)}</span>
    </li>)}</ul>}
    {rows.length > CHANGES_SHOWN && <p className="access__row-note">{(rows.length - CHANGES_SHOWN).toLocaleString()} earlier ones are in the History.</p>}
    {!rows.length && none && <p className="access__none">{none}</p>}
    {CANNOT_TELL[kind] && <p className="access__none">{CANNOT_TELL[kind]}</p>}
  </Section>;
}

/** `/admin/access/history`: every saved revision of the policy, and the way back to one. */
export default function PolicyHistory() {
  const model = useAccessModel();
  const editing = usePolicyEditing({ onPublished: model.reload });
  const { policy } = editing;
  const change = policyChange(editing);
  return <div className="access access--history">
    <header className="access__head access-head">
      <div className="access-head__top">
        <h1 className="access__title">History</h1>
        <EditSlot done={change.done} busy={Boolean(change.dock)} />
      </div>
      <p className="access-head__summary">Every saved revision of the access policy and every change of owner or administrator, newest first.</p>
    </header>
    {editing.loading ? <LoadingState label="the policy history" rows={4} />
      : !policy ? (editing.lock?.reason === 'refused'
        ? <AccessProblem error={{ status: 403 }} what="The policy history" />
        : <EditingLock editing={editing} />)
        : <>
          <EditingLock editing={editing} />
          <div className="access__history"><HistoryRows editing={editing} /></div>
          <ReviewDock change={change.dock} />
        </>}
  </div>;
}
