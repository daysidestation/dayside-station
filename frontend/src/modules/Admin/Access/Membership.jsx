import React from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@mantine/core';
import { EntityLink } from './EntityPage.jsx';
import { HISTORY_PATH } from './accessLinks.js';
import { PLACE, VERB, WORD } from './words.js';

const NAME = { member: 'a member', admin: 'an administrator', owner: 'the owner' };
const MEANS = {
  member: 'A member uses the house’s apps. Admin is for administrators.',
  admin: 'An administrator opens Admin and changes how the house is set up. An administrator cannot make or unmake another administrator.',
  owner: 'The owner is an administrator who also decides who the other administrators are. A household has exactly one.',
};
const UNFIT = {
  not_adult: 'A child’s account cannot be an administrator or the owner.',
  no_sign_in: <>This person has no password yet, so they cannot be an administrator or the owner. <Link to="/admin/household/members">Invite them on the Members page</Link>.</>,
  no_profile: 'This person has no profile, so their place cannot be changed.',
};

/** What a previewed or published change does, in plain words. From the server's own summary. */
export function membershipLines(summary) {
  if (!summary) return [];
  if (summary.kind === 'handover') return [
    `${summary.personId} becomes the owner, and decides from then on who the administrators are.`,
    `${summary.outgoing} stops being the owner and stays an administrator.`,
    `${summary.personId} also becomes the head of the household: whatever the house does for its head by default (the health, fitness and feed pages, the assistants) is then done for ${summary.personId}. Some of it follows only when the server next restarts.`,
    `Both are signed out everywhere. ${summary.outgoing} signs in again as an administrator, ${summary.personId} as the owner.`,
  ];
  return [
    summary.to === 'admin' ? `${summary.personId} becomes an administrator, and can open Admin.`
      : `${summary.personId} becomes a member again, and can no longer open Admin.`,
    `${summary.personId} is signed out everywhere and signs in again for it to apply. Their other roles are kept.`,
  ];
}

/**
 * A change of place, as the review dock shows it, and what the last one did.
 * A handover is asked twice: the review, then the confirmation, both with the red "Hand over".
 */
export function placeChange(editing) {
  if (!editing) return { dock: null, done: null };
  const { preview, confirming, busy, failure, done } = editing;
  const history = <Link to={HISTORY_PATH}>History</Link>;
  const said = done && !preview ? (done.kind === 'handover'
    ? { text: `Published. ${done.personId} is now the owner, and you are an administrator. You have been signed out.`, extra: <a href="/admin/access">Sign in again</a> }
    : { text: `Published. ${done.personId} is now ${NAME[done.to]}, and signs in again for it to apply.`,
      // The place it was before is what Undo asks for; the owner's own handover has no way back from here.
      onUndo: done.from && done.from !== 'owner' && done.to !== 'owner' ? () => editing.review({ kind: 'role', personId: done.personId, role: done.from }) : null })
    : null;
  if (failure) return { done: said, dock: { state: 'failed', text: failure, onDismiss: editing.dismiss, extra: history } };
  if (!preview) return { done: said, dock: busy ? { state: 'asking' } : null };
  const { summary } = preview;
  const handover = summary.kind === 'handover';
  if (handover && confirming) return { done: said, dock: {
    state: 'review', step: 'confirm', danger: true, busy, title: `Make ${summary.personId} the owner?`,
    what: [{ text: `You cannot take this back yourself. Only ${summary.personId} can hand the ownership on again, and ${summary.personId} can make you a member.` }],
    who: <p>{summary.personId} and {summary.outgoing}. Nobody else’s place changes.</p>,
    when: <p>At once. Both are signed out everywhere.</p>,
    commit: VERB.handOver, onCommit: editing.publish, onCancel: editing.back,
  } };
  return { done: said, dock: {
    state: 'review', step: 'review', danger: handover, busy,
    title: handover ? `Hand over ownership to ${summary.personId}` : summary.to === 'admin' ? `Make ${summary.personId} an administrator` : `Make ${summary.personId} a member`,
    what: membershipLines(summary).map(text => ({ text })),
    who: <p>{handover ? `${summary.personId} and ${summary.outgoing}.` : `${summary.personId}.`} Nobody else’s place changes.</p>,
    when: <p>{handover ? 'Nothing is changed until you confirm on the next step.' : 'At once: publishing changes the person’s profile, which is what is in force today, and records it in the History.'}</p>,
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
      <span className="access-through__label">Place</span>
      <span className="access-through__value access__none">{editing.error.status === 403 || editing.error.status === 401
        ? 'Only an administrator can read who the owner and the administrators are.'
        : 'The household’s people could not be read just now, so this person’s place is not shown and cannot be changed from here.'}</span>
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
    <span className="access-through__label">Place</span>
    <span className="access-through__value"><b className="access-through__name">{PLACE[place] ?? place}</b>
      <span className="access-through__note">{MEANS[place]}</span></span>
    <span className="access-through__state">{WORD.inForce}</span>
    {edit && <span className="access-through__control" role="group" aria-label="Change the place">
      {!canChange && !handedOver && <span className="access__row-note">
        {ownerId ? <>Only the owner, <EntityLink kind="person" id={ownerId} />, changes this.{self ? ' An administrator cannot change their own place.' : ''}</>
          : 'This household has no owner on record, so nobody can change this from here.'}</span>}
      {canChange && self && !handedOver && <span className="access__row-note">You stop being the owner only by handing the ownership to another adult who can sign in.{' '}
        {successors.length ? <>Open the person who takes over: <span className="access__run">{successors.map(row => <EntityLink key={row.id} kind="person" id={row.id} />)}</span></>
          : 'Nobody else is an adult who can sign in, so there is nobody to hand over to.'}</span>}
      {canChange && !self && !quiet && (person.unfit && place === 'member'
        ? <span className="access__row-note">{UNFIT[person.unfit]}</span>
        : <>
          {place === 'member' && <Button size="compact-xs" variant="default"
            onClick={() => editing.review({ kind: 'role', personId: person.id, role: 'admin' })}>Make an administrator</Button>}
          {place === 'admin' && <Button size="compact-xs" variant="default"
            onClick={() => editing.review({ kind: 'role', personId: person.id, role: 'member' })}>Make a member</Button>}
          {!person.unfit && <Button size="compact-xs" variant="subtle" color="red"
            onClick={() => editing.review({ kind: 'handover', personId: person.id })}>Hand over ownership</Button>}
          {person.unfit && <span className="access__row-note">{UNFIT[person.unfit]}</span>}
        </>)}
    </span>}
  </li>;
}
