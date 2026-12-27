import React from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@mantine/core';
import { EntityLink } from './EntityPage.jsx';
import { HISTORY_PATH } from './accessLinks.js';
import { HISTORY, PERSON, PLACE, PLACE_EDIT, VERB, WORD } from './words.js';

const UNFIT = {
  ...PLACE_EDIT.unfit,
  no_sign_in: <>{PLACE_EDIT.unfit.no_sign_in} <Link to="/admin/household/members">{PLACE_EDIT.invite}</Link>.</>,
};

/** What a previewed or published change does, in plain words. From the server's own summary. */
export function membershipLines(summary) {
  if (!summary) return [];
  if (summary.kind === 'handover') return PLACE_EDIT.handover(summary.personId, summary.outgoing);
  return PLACE_EDIT.becomes(summary.personId, summary.to);
}

/**
 * A change of place, as the review dock shows it, and what the last one did.
 * A handover is asked twice: the review, then the confirmation, both with the red "Hand over".
 */
export function placeChange(editing) {
  if (!editing) return { dock: null, done: null };
  const { preview, confirming, busy, failure, done } = editing;
  const history = <Link to={HISTORY_PATH}>{HISTORY.title}</Link>;
  const said = done && !preview ? (done.kind === 'handover'
    ? { text: done.warning ? done.text : PLACE_EDIT.handedOver(done.personId), extra: <a href="/admin/access">{PLACE_EDIT.signInAgain}</a> }
    : { text: PLACE_EDIT.done(done.personId, done.to),
      // The place it was before is what Undo asks for; the owner's own handover has no way back from here.
      onUndo: done.from && done.from !== 'owner' && done.to !== 'owner' ? () => editing.review({ kind: 'role', personId: done.personId, role: done.from }) : null })
    : null;
  if (failure) return { done: said, dock: { state: 'failed', text: failure, onDismiss: editing.dismiss, extra: history } };
  if (!preview) return { done: said, dock: busy ? { state: 'asking' } : null };
  const { summary } = preview;
  const handover = summary.kind === 'handover';
  const who = <p>{PLACE_EDIT.who(summary.personId, handover ? summary.outgoing : null)}</p>;
  if (handover && confirming) return { done: said, dock: {
    state: 'review', step: 'confirm', danger: true, busy, title: PLACE_EDIT.confirmTitle(summary.personId),
    what: [{ text: PLACE_EDIT.confirmWhat(summary.personId) }],
    who, when: <p>{PLACE_EDIT.confirmWhen}</p>,
    commit: VERB.handOver, onCommit: editing.publish, onCancel: editing.back,
  } };
  return { done: said, dock: {
    state: 'review', step: 'review', danger: handover, busy,
    title: PLACE_EDIT.title[handover ? 'handover' : summary.to === 'admin' ? 'admin' : 'member'](summary.personId),
    what: membershipLines(summary).map(text => ({ text })),
    who, when: <p>{handover ? PLACE_EDIT.whenHandover : PLACE_EDIT.whenPublished}</p>,
    commit: handover ? VERB.handOver : VERB.publish, onCommit: handover ? editing.proceed : editing.publish, onCancel: editing.cancel,
  } };
}

/** This person's place as the household's own list has it, or null where the server has no such route. */
export function placeOf(data, editing) {
  const person = editing?.membership?.people.find(row => row.id === data.id);
  if (!person) return null;
  const handedOver = editing.done?.kind === 'handover';
  return handedOver && editing.done.personId === person.id ? 'owner' : person.membership;
}

/**
 * The Place row of "Gets access through": member, administrator or owner. It
 * is what is in force today, in every mode. In Edit the owner changes another
 * adult's place here, or hands the ownership over; everybody else reads why not.
 */
export default function PlaceRow({ data, editing, edit = false }) {
  if (!editing) return null;
  const { membership } = editing;
  if (!membership) {
    if (editing.loading || !editing.error || editing.error.status === 404) return null;
    return <li className="access-through__row">
      <span className="access-through__label">{PERSON.place}</span>
      <span className="access-through__value access__none">{editing.error.status === 403 || editing.error.status === 401
        ? PLACE_EDIT.onlyAdminReads : PLACE_EDIT.unread}</span>
    </li>;
  }
  const person = membership.people.find(row => row.id === data.id);
  if (!person) return null;
  const { you, ownerId, canChange } = membership;
  const self = person.id === you;
  // After a handover this sign-in has ended and nothing is read again: the page shows what was published, and offers nothing more.
  const handedOver = editing.done?.kind === 'handover';
  const place = placeOf(data, editing);
  const successors = membership.people.filter(row => row.id !== you && !row.unfit);
  // One thing at a time: while a change is on screen its own buttons are the only ones.
  const quiet = editing.held || handedOver;
  return <li className="access-through__row access-through__row--place">
    <span className="access-through__label">{PERSON.place}</span>
    <span className="access-through__value"><b className="access-through__name">{PLACE[place] ?? place}</b>
      <span className="access-through__note">{PLACE_EDIT.means[place]}</span></span>
    <span className="access-through__state">{WORD.inForce}</span>
    {edit && <span className="access-through__control" role="group" aria-label={PLACE_EDIT.change}>
      {!canChange && !handedOver && <span className="access__row-note">
        {ownerId ? <>{PLACE_EDIT.onlyOwner} <EntityLink kind="person" id={ownerId} />{PLACE_EDIT.changesThis}{self ? ` ${PLACE_EDIT.notOwn}` : ''}</>
          : PLACE_EDIT.noOwner}</span>}
      {canChange && self && !handedOver && <span className="access__row-note">{PLACE_EDIT.ownerStays}{' '}
        {successors.length ? <>{PLACE_EDIT.successors} <span className="access__run">{successors.map(row => <EntityLink key={row.id} kind="person" id={row.id} />)}</span></>
          : PLACE_EDIT.noSuccessor}</span>}
      {canChange && !self && !quiet && (person.unfit && place === 'member'
        ? <span className="access__row-note">{UNFIT[person.unfit]}</span>
        : <>
          {place === 'member' && <Button size="compact-xs" variant="default"
            onClick={() => editing.review({ kind: 'role', personId: person.id, role: 'admin' })}>{PLACE_EDIT.makeAdmin}</Button>}
          {place === 'admin' && <Button size="compact-xs" variant="default"
            onClick={() => editing.review({ kind: 'role', personId: person.id, role: 'member' })}>{PLACE_EDIT.makeMember}</Button>}
          {!person.unfit && <Button size="compact-xs" variant="subtle" color="red"
            onClick={() => editing.review({ kind: 'handover', personId: person.id })}>{PLACE_EDIT.handOver}</Button>}
          {person.unfit && <span className="access__row-note">{UNFIT[person.unfit]}</span>}
        </>)}
    </span>}
  </li>;
}
