import { TextInput } from '@mantine/core';
import { useEffect, useRef, useState } from 'react';
import ProfileAvatar from '#frontend/lib/identity/ProfileAvatar.jsx';
import { Button, Sheet, Skeleton } from '#frontend/lib/ui/index.js';
import { isLost } from './gatheringDesk.js';
import { GATHERING_POLL_MS, useGathering } from './useGathering.js';
import './GatheringHost.scss';

/** Somebody who keeps using the page is reported about this often. */
const USED_MS = 60_000;

/**
 * One gathering on a page of somebody's own: who is here, what is open, and what they may start.
 *
 * The app that is open draws itself in the stage. One activity takes the place of another there, and everything around
 * the stage stays as it is.
 *
 * @param {Object} props
 * @param {string} props.id  use it as the `key` too
 * @param {{id: string, name: string|null}|null} props.me  the person signed in here. Anybody else gives a name
 * @param {Map<string, {label: string, start: string, View: React.ComponentType}>} props.activities
 *   what this page can show, by kind. `label` is its name inside a sentence, and `start` is on the button that starts it.
 *   `View` gets `view` as the app's server sent it, `part`, its row in the gathering (`activity`), the `people` here, `desk`
 *   to ask things of the gathering, and `press(ask)`, which says a refusal on the page
 */
export default function GatheringHost({ id, me, activities }) {
  const desk = useGathering({ id });
  const { gathering, status, connected, refused, join, seen } = desk;
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);

  const person = me?.id, name = me?.name;
  useComeIn(status === 'new' && !refused && person && name ? { person, name } : null, join);
  useUse(status === 'here', seen);

  const press = async ask => {
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    const answer = await ask();
    const { error, message } = answer;
    setBusy(false);
    // A lost connection has its own line.
    if (error && !isLost(answer)) setRefusal(message ?? 'That did not work. Try again.');
  };

  if (status === 'over') return <div className="gathering gathering--words"><p role="status">This is over. You can close this page.</p></div>;
  const lost = !connected && <p className="gathering__notice" role="status">Lost the connection. Trying again.</p>;
  if (status === 'new' && !me) return <NameQuestion notice={lost} refusal={refused ?? refusal} busy={busy} onCome={said => press(() => join({ name: said }))} />;
  if (!gathering && refused) {
    return (
      <div className="gathering gathering--words">
        {lost}
        <p role="alert">{refused}</p>
        <Button density="compact" disabled={busy} onClick={() => press(() => join({ person, name }))}>Try again</Button>
      </div>
    );
  }
  if (!gathering) return <>{lost}<GatheringShape /></>;

  const { attendees, activity: open, activities: rows, you } = gathering;
  const shown = open && activities.get(open.kind);
  const row = open && rows.find(({ id: each }) => each === open.id);
  const notReady = row ? attendees.filter(({ id: each, ready }) => !ready && row.holders.some(({ part, attendeeId }) => (
    attendeeId === each && !row.parts.find(spec => spec.id === part).watches))) : [];
  const choices = <Choices rows={rows} activities={activities} busy={busy} press={press} desk={desk} />;
  return (
    <div className="gathering">
      <div className="gathering__bar">
        <ul className="gathering__people" aria-label="Who is here">{attendees.map(each => <li key={each.id} data-away={each.away || undefined}>
          <ProfileAvatar id={each.person} name="" size={96} /><span>{each.name}</span>{each.away && <small>away</small>}
        </li>)}</ul>
        <Finish open={shown && open} label={shown?.label} busy={busy} press={press} desk={desk} />
      </div>
      {lost}
      {(refused ?? refusal) && <p className="gathering__notice" role="alert">{refused ?? refusal}</p>}
      {notReady.map(each => <p key={each.id} className="gathering__notice" role="status">{`${each.name} is not ready yet.`}</p>)}
      {open && choices}
      <div className="gathering__stage">
        {shown && <shown.View key={open.id} view={open.view} part={open.part} activity={row} people={attendees} you={you.attendeeId}
          desk={desk} press={press} busy={busy} />}
        {open && !shown && <p className="gathering__words" role="status">This page cannot show what the others are doing. Load it again.</p>}
        {!open && <div className="gathering__idle">
          {attendees.every(({ id: each, away }) => away || each === you.attendeeId) ? <Alone /> : <h2>What do you want to do?</h2>}
          {choices}
        </div>}
      </div>
    </div>
  );
}

/** Comes in as this person, and tries again while the station does not answer. */
function useComeIn(as, join) {
  const [tries, setTries] = useState(0);
  const { person, name } = as ?? {};
  useEffect(() => {
    if (!person) return undefined;
    let timer, gone = false;
    void join({ person, name }).then(answer => {
      if (!gone && isLost(answer)) timer = setTimeout(() => setTries(tries + 1), GATHERING_POLL_MS);
    });
    return () => { gone = true; clearTimeout(timer); };
  }, [person, name, join, tries]);
}

/** Calls `seen` when somebody presses a key or touches the page, and not again for a while. */
function useUse(here, seen) {
  const last = useRef(-Infinity);
  useEffect(() => {
    if (!here) return undefined;
    const used = () => {
      if (Date.now() - last.current < USED_MS) return;
      last.current = Date.now();
      void seen({ input: true });
    };
    window.addEventListener('pointerdown', used, true);
    window.addEventListener('keydown', used, true);
    return () => {
      window.removeEventListener('pointerdown', used, true);
      window.removeEventListener('keydown', used, true);
    };
  }, [here, seen]);
}

/** What waits can go on, and what is not in the gathering can be started. */
function Choices({ rows, activities, busy, press, desk }) {
  const waiting = rows.filter(({ kind, state }) => state === 'paused' && activities.has(kind));
  const startable = [...activities].filter(([kind]) => !rows.some(row => row.kind === kind));
  if (!waiting.length && !startable.length) return null;
  return (
    <div className="gathering__choices">
      {waiting.map(({ id, kind }) => <Button key={id} density="compact" disabled={busy}
        onClick={() => press(() => desk.resumeActivity(id))}>{`Go back to ${activities.get(kind).label}`}</Button>)}
      {startable.map(([kind, { start }]) => <Button key={kind} density="compact" disabled={busy}
        onClick={() => press(() => desk.openActivity(kind))}>{start}</Button>)}
    </div>
  );
}

function Finish({ open, label, busy, press, desk }) {
  const [asking, setAsking] = useState(false);
  const choose = ask => { setAsking(false); void press(ask); };
  return <>
    <Button variant="secondary" density="compact" onClick={() => setAsking(true)}>Finish</Button>
    <Sheet open={asking} onClose={() => setAsking(false)} title="Finish" closeClassName="gathering__close">
      <div className="gathering__finish">
        {open && <>
          <Button variant="secondary" density="compact" disabled={busy} onClick={() => choose(() => desk.closeActivity(open.id))}>{`Put ${label} away`}</Button>
          <p>Everybody stays here, and you can start something else.</p>
        </>}
        <Button variant="secondary" density="compact" tone="danger" disabled={busy} onClick={() => choose(desk.end)}>Finish for everybody</Button>
        <p>This closes it on every screen.</p>
      </div>
    </Sheet>
  </>;
}

function Alone() {
  return <>
    <h2>Nobody else is here yet.</h2>
    <p>Anybody at home can come in at this address:</p>
    <p className="gathering__address">{globalThis.location.href.replace(/^https?:\/\//, '')}</p>
  </>;
}

function NameQuestion({ notice, refusal, busy, onCome }) {
  const [name, setName] = useState('');
  const said = name.trim();
  return (
    <form className="gathering gathering--words" onSubmit={event => { event.preventDefault(); if (said) onCome(said); }}>
      {notice}
      {refusal && <p role="alert">{refusal}</p>}
      <h2>Join the others</h2>
      <TextInput label="What is your name?" value={name} onChange={event => setName(event.currentTarget.value)}
        size="lg" maxLength={40} autoComplete="given-name" autoFocus data-autofocus />
      <Button type="submit" density="compact" disabled={!said || busy}>Come in</Button>
    </form>
  );
}

/** The page before the station has answered: who is here, and the stage. */
export function GatheringShape() {
  return (
    <div className="gathering" aria-hidden="true">
      <div className="gathering__bar"><div className="gathering__people"><Skeleton height={40} circle /><Skeleton height={40} circle /></div></div>
      <div className="gathering__stage"><Skeleton height="100%" radius="lg" /></div>
    </div>
  );
}
