import React, { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@mantine/core';
import { EntityLink, Section } from './EntityPage.jsx';
import { ACCESS_HOME } from './accessLinks.js';

const PLACES = [['member', 'Member'], ['admin', 'Administrator'], ['owner', 'Owner']];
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

function Review({ editing }) {
  const { preview, confirming, busy, failure, done } = editing;
  const panel = useRef(null);
  useEffect(() => { if (preview || failure || done) panel.current?.scrollIntoView?.({ block: 'nearest' }); }, [preview, failure, done, confirming]);
  if (failure) return <div ref={panel} className="access__review access__review--problem" role="alert">
    <p>{failure}</p>
    <div className="access__actions"><Button size="xs" variant="default" onClick={editing.dismiss}>Close</Button>
      <Link to={`${ACCESS_HOME}/history`}>History</Link></div>
  </div>;
  if (done && !preview) return <div ref={panel} className="access__review access__review--done" role="status">
    {done.kind === 'handover'
      ? <><p>Published. {done.personId} is now the owner, and you are an administrator.</p>
        <p className="access__row-note">You have been signed out. <a href="/admin/access">Sign in again</a> to carry on.</p></>
      : <><p>Published. {done.personId} is now {NAME[done.to]}.</p>
        <p className="access__row-note">They have been signed out and sign in again for it to apply. The change is in the <Link to={`${ACCESS_HOME}/history`}>History</Link>.</p></>}
  </div>;
  if (!preview) return busy ? <p className="access__review access__review--busy" role="status">Asking the server what this would change…</p> : null;
  const { summary } = preview;
  const handover = summary.kind === 'handover';
  const lines = membershipLines(summary);
  if (handover && confirming) return <section ref={panel} className="access__review access__review--problem" aria-label="Confirm the handover">
    <h3>Make {summary.personId} the owner?</h3>
    <p>You cannot take this back yourself. Only {summary.personId} can hand the ownership on again, and {summary.personId} can make you a member.</p>
    <div className="access__actions">
      <Button size="sm" color="red" loading={busy} onClick={editing.publish}>Yes, make {summary.personId} the owner</Button>
      <Button size="sm" variant="subtle" disabled={busy} onClick={editing.back}>Go back</Button>
    </div>
  </section>;
  return <section ref={panel} className="access__review" aria-label="Review the change">
    <h3>{handover ? `Hand over ownership to ${summary.personId}` : summary.to === 'admin' ? `Make ${summary.personId} an administrator` : `Make ${summary.personId} a member`}</h3>
    <ul className="access__review-lines">{lines.map(line => <li key={line}><span>{line}</span></li>)}</ul>
    <p className="access__review-after">{handover ? 'Nothing is changed until you confirm on the next step.' : 'Publishing changes the person’s profile and records it in the History.'} Nobody else’s place changes.</p>
    <div className="access__actions">
      {handover ? <Button size="sm" disabled={busy} onClick={editing.proceed}>Continue</Button>
        : <Button size="sm" loading={busy} onClick={editing.publish}>Publish</Button>}
      <Button size="sm" variant="subtle" disabled={busy} onClick={editing.cancel}>Cancel</Button>
    </div>
  </section>;
}

/**
 * A person's place in the household: member, administrator or owner. The
 * owner changes another adult's place here, or hands the ownership over.
 * Everybody else reads it. Renders nothing where the server has no such route.
 */
export default function Membership({ data, editing }) {
  if (!editing) return null;
  const { membership } = editing;
  if (!membership) {
    if (editing.loading || !editing.error || editing.error.status === 404) return null;
    return <Section title="Place in the household" job="Member, administrator or owner.">
      <p className="access__lock">{editing.error.status === 403 || editing.error.status === 401
        ? 'Only an administrator can read who the owner and the administrators are.'
        : 'The household’s people could not be read just now, so this person’s place is not shown and cannot be changed from here.'}</p>
    </Section>;
  }
  const person = membership.people.find(row => row.id === data.id);
  if (!person) return null;
  const { you, ownerId, canChange } = membership;
  const self = person.id === you;
  // After a handover this sign-in has ended and nothing is read again: the page shows what was published, and offers nothing more.
  const handedOver = editing.done?.kind === 'handover';
  const place = handedOver && editing.done.personId === person.id ? 'owner' : person.membership;
  const successors = membership.people.filter(row => row.id !== you && !row.unfit);
  // One thing at a time: while a change is on screen its own buttons are the only ones.
  const quiet = editing.held || handedOver;
  return <Section title="Place in the household" width="aside" job="Member, administrator or owner. The old checks read it from the person’s profile, and only the owner changes it.">
    <ol className="access-place" aria-label="Place in the household">
      {PLACES.map(([id, label]) => <li key={id} className={`access-place__step${id === place ? ' access-place__step--current' : ''}`}
        aria-current={id === place ? 'true' : undefined}>{label}</li>)}
    </ol>
    <p className="access-place__means">{MEANS[place]}</p>
    <Review editing={editing} />
    {!canChange && !handedOver && <p className="access__lock">
      {ownerId ? <>Only the owner, <EntityLink kind="person" id={ownerId} />, can change this. {self ? 'An administrator cannot change their own place.' : 'This sign-in is an administrator’s, so it can read it.'}</>
        : 'This household has no owner on record, so nobody can change this from here.'}</p>}
    {canChange && self && !handedOver && <>
      <p className="access__decides">You are the owner. You stop being the owner only by handing the ownership to another adult who can sign in, so the household always has one.</p>
      {successors.length ? <p className="access__decides">Open the person who takes over: <span className="access__run">{successors.map(row => <EntityLink key={row.id} kind="person" id={row.id} />)}</span></p>
        : <p className="access__none">Nobody else is an adult who can sign in, so there is nobody to hand over to.</p>}
    </>}
    {canChange && !self && !quiet && (person.unfit && place === 'member'
      ? <p className="access__row-note">{UNFIT[person.unfit]}</p>
      : <div className="access-place__actions">
        {place === 'member' && <Button size="xs" variant="default"
          onClick={() => editing.review({ kind: 'role', personId: person.id, role: 'admin' })}>Make an administrator</Button>}
        {place === 'admin' && <Button size="xs" variant="default"
          onClick={() => editing.review({ kind: 'role', personId: person.id, role: 'member' })}>Make a member</Button>}
        {!person.unfit && <Button size="xs" variant="subtle" color="red"
          onClick={() => editing.review({ kind: 'handover', personId: person.id })}>Hand over ownership</Button>}
        {person.unfit && <span className="access__row-note">{UNFIT[person.unfit]}</span>}
      </div>)}
  </Section>;
}
