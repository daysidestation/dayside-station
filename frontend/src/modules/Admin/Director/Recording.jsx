import React, { useEffect, useRef, useState } from 'react';
import { Alert, Button, Checkbox, NativeSelect, Paper, Progress, Radio, Stack, Text, VisuallyHidden } from '@mantine/core';
import { SubmitButton } from '../../../lib/ui/SubmitButton.jsx';
import { createAppLogger } from '../../../lib/ui/createAppLogger.js';
import { MemberAvatar } from '../shared/MemberAvatar.jsx';
import { isLive, press, send, useRecording } from './useRecording.js';

// Only the names of actions and the station's codes are logged, never an answer.
const logger = createAppLogger('admin-director');

const KINDS = { 'heart-rate': 'heart rate', cadence: 'cadence' };
const ROOM_PROBLEMS = {
  'room-unhealthy': room => `${room} reports a fault.`,
  'controller-unpaired': (_room, { controllerId }) => `${controllerId ? nameOf(controllerId) : 'The controller'} is not paired.`,
  'equipment-unclear': room => `The equipment list of ${room} is not clear: something is listed twice.`,
  'screen-elsewhere': room => `The filming screen of ${room} is not the one this station serves.`,
  'screen-unconfirmed': (_room, { screenId }) => `${nameOf(screenId)} is not confirmed for filming. Whoever looks after the station has to confirm it in the equipment list.`,
  'home-workout-active': room => `A workout is running at home with equipment of ${room}. Finish it first.`,
};
const SENSOR_PROBLEMS = {
  'sensor-unclear': 'the equipment list does not say clearly how it is received.',
  'home-workout-active': 'a workout at home is using it. Finish it first.',
};
const INTERRUPTIONS = {
  expired: 'No Director page was open for two minutes, so the take ran out.',
  restart: 'The station restarted during the take.',
  'route-unavailable': 'A sensor or its receiver was lost, or the equipment list changed.',
  'display-lost': 'The filming screen was closed or stopped answering.',
  'controller-reboot': 'The controller restarted.',
  'acquisition-failed': 'Not all of the equipment could be taken.',
};
const REASONS = [['finished', 'The take is finished'], ['film-again', 'It has to be filmed again'], ['stopped', 'Stopped for another reason']];

/** `studio-screen` as a person says it. */
function nameOf(id) {
  const words = String(id).replace(/[-_.]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
const sensorName = ({ id, kind }) => `${nameOf(id)} (${KINDS[kind] ?? nameOf(kind).toLowerCase()})`;
function listed(items) {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}
const minutes = seconds => (seconds < 60 ? `${Math.round(seconds)} seconds` : Math.round(seconds / 60) === 1 ? '1 minute' : `${Math.round(seconds / 60)} minutes`);
const clock = ms => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
const time = at => new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const receiversOf = sensors => [...new Set(sensors.flatMap(sensor => sensor.receiverIds))];

const Facts = ({ children }) => <dl className="director-facts">{children}</dl>;
const Fact = ({ label, children }) => <div><dt>{label}</dt><dd>{children}</dd></div>;

/** One choice is made and shown. Several are a list. */
function Choice({ label, options, value, onChange }) {
  if (options.length === 1) return <Fact label={label}>{options[0].label}</Fact>;
  return <Fact label={label}><NativeSelect aria-label={label} size="md" data={options} value={value} onChange={event => onChange(event.currentTarget.value)} /></Fact>;
}

/** The selection of step 1 and every reason why it cannot be filmed. */
function choose({ rooms, programs }, picked) {
  const problems = [];
  const room = rooms?.find(({ id }) => id === picked.room) ?? rooms?.find(each => !each.problems.length) ?? rooms?.[0];
  const program = programs?.find(({ id }) => id === picked.program) ?? programs?.find(({ approved }) => approved) ?? programs?.[0];
  if (!program) problems.push(programs ? 'No program is listed.' : 'The list of programs cannot be read.');
  else if (!program.approved) problems.push(`“${program.title}” is not approved for filming.`);
  if (!room) return { program, problems: [...problems, rooms ? 'No room is listed.' : 'The list of rooms and equipment cannot be read.'], sensors: [], chosen: [] };
  problems.push(...room.problems.map(code => ROOM_PROBLEMS[code]?.(nameOf(room.id), room) ?? `${nameOf(room.id)} is not ready.`));
  const sensors = room.sensors.map(sensor => ({ ...sensor, why: [
    ...sensor.problems.map(code => SENSOR_PROBLEMS[code] ?? 'it is not ready.'),
    ...(sensor.unavailableReceivers?.length ? [`${listed(sensor.unavailableReceivers.map(nameOf))} does not answer, or could not give it back to home later.`] : []),
  ] }));
  const ready = sensors.filter(({ why }) => !why.length);
  const chosen = ready.filter(({ id }) => !picked.sensors || picked.sensors.includes(id));
  if (!sensors.length) problems.push(`${nameOf(room.id)} has no sensors.`);
  else if (!ready.length) problems.push(...sensors.map(sensor => `${sensorName(sensor)}: ${sensor.why[0]}`));
  else if (!chosen.length) problems.push('No sensor is chosen.');
  return { room, program, problems, sensors, chosen };
}

function ChooseStep({ data, picked, setPicked, busy, onNext }) {
  const { participant, rooms, programs } = data;
  const { room, program, problems, sensors, chosen } = choose(data, picked);
  const pick = change => setPicked(current => ({ ...current, ...change }));
  return (
    <>
      <Facts>
        <Fact label="Who">
          <span className="director-facts__who"><span aria-hidden="true"><MemberAvatar id={participant.id} name={participant.name} size={36} /></span>{participant.name}</span>
        </Fact>
        {program && <Choice label="Program" value={program.id} onChange={id => pick({ program: id })}
          options={programs.map(each => ({ value: each.id, label: `${each.title}, ${minutes(each.durationSeconds)}` }))} />}
        {room && <Choice label="Room" value={room.id} onChange={id => pick({ room: id, sensors: null })}
          options={rooms.map(each => ({ value: each.id, label: nameOf(each.id) }))} />}
        {sensors.length === 1 && <Fact label="Sensor">{sensorName(sensors[0])}</Fact>}
        {room?.screenId && <Fact label="Filming screen">{nameOf(room.screenId)}</Fact>}
        {room?.controllerId && <Fact label="Controller">{nameOf(room.controllerId)}, worked from this page</Fact>}
      </Facts>
      {sensors.length > 1 && (
        <Checkbox.Group label="Sensors" value={chosen.map(({ id }) => id)} onChange={ids => pick({ sensors: ids })}>
          <Stack gap="xs" mt="xs">
            {sensors.map(sensor => <Checkbox key={sensor.id} size="md" value={sensor.id} label={sensorName(sensor)} disabled={sensor.why.length > 0}
              description={sensor.why.length ? `Not ready: ${sensor.why[0]}` : undefined} />)}
          </Stack>
        </Checkbox.Group>
      )}
      {problems.length > 0 && (
        <Alert color="yellow" title="Not ready to film" id="director-recording-why">
          <ul className="director-reasons">{problems.map(problem => <li key={problem}>{problem}</li>)}</ul>
        </Alert>
      )}
      <div className="director-actions">
        <SubmitButton as={Button} type="button" size="md" pending={busy} blocked={problems.length > 0}
          aria-describedby={problems.length ? 'director-recording-why' : undefined}
          onClick={() => onNext({ room, program, sensors: chosen })}>Continue</SubmitButton>
      </div>
    </>
  );
}

function EquipmentStep({ who, title, sensors, screenId, controllerId, busy, onTake, onBack, onStop }) {
  return (
    <>
      <Text size="sm">This is for “{title}” with {who}. Taking the equipment changes this:</Text>
      <ul className="director-reasons">
        {sensors.map(sensor => <li key={sensor.id}><strong>{sensorName(sensor)}</strong> stops going to Fitness at home. {listed(sensor.receiverIds.map(nameOf))} sends it to the take only.</li>)}
        <li>{nameOf(screenId)} and {nameOf(controllerId)} belong to this take.</li>
      </ul>
      <Text size="sm">Everything else at home goes on as usual. The equipment stays with the take until you hand it back: nothing goes back by itself.</Text>
      <div className="director-actions">
        <SubmitButton as={Button} type="button" size="md" pending={busy} onClick={onTake}>Take the equipment</SubmitButton>
        <Button variant="default" size="md" disabled={busy} onClick={onBack ?? onStop}>{onBack ? 'Back' : 'Stop this take'}</Button>
      </div>
    </>
  );
}

function ScreenStep({ take, display, code, held, busy, onCode, onHide, onStop }) {
  const address = display.address ?? `http://${window.location.hostname}:${display.port}/`;
  const elsewhere = !held && take.screen !== 'unassigned';
  return (
    <>
      <Text size="sm">On the device you film, open a private browser window at this address:</Text>
      <p className="director-address"><code>{address}</code></p>
      {display.stationOnly && <Text size="sm">It opens only on the computer that the station runs on.</Text>}
      {!display.address && <Text size="sm" c="dimmed">If it does not open, use the station’s number address (like 192.168.1.20) in place of its name.</Text>}
      {code ? (
        <>
          <Text size="sm" id="director-code-help">Type this access code there and press Connect display. It has 64 characters without spaces: digits, and letters from a to f. It works once and is shown only now.</Text>
          <code className="director-code" aria-describedby="director-code-help">{code.match(/.{1,4}/g).map((part, index) => <span key={index}>{part}</span>)}</code>
          <Text size="sm">Waiting for the screen. This page goes on by itself when it has connected.</Text>
          <div className="director-actions">
            <Button variant="default" size="md" onClick={onHide}>Hide the code</Button>
            <Button variant="default" size="md" disabled={busy} onClick={onStop}>Stop this take</Button>
          </div>
        </>
      ) : (
        <>
          {elsewhere && <Alert color="yellow" title={take.screen === 'connected' ? 'A screen is connected, but not from this page' : 'A code was already given out'}>
            The take was set up in another tab, by somebody else, or before this page was reloaded. Its code and its play and pause key are kept nowhere, so this page cannot have them again.
            If the other page is still open, go on there. Otherwise show a new code here: the old code, the connected screen and the other page then stop working for this take.
          </Alert>}
          {held && <Text size="sm">The code is hidden. If the screen still needs one, show a new code. The old one then stops working.</Text>}
          <div className="director-actions">
            <SubmitButton as={Button} type="button" size="md" pending={busy} onClick={onCode}>{held || elsewhere ? 'Show a new access code' : 'Show the access code'}</SubmitButton>
            <Button variant="default" size="md" disabled={busy} onClick={onStop}>Stop this take</Button>
          </div>
        </>
      )}
    </>
  );
}

const PLAYBACK = { playing: 'Playing', paused: 'Paused', complete: 'The program has finished' };

function Elapsed({ take, at }) {
  const [, tick] = useState(0);
  const playing = take.playback === 'playing';
  useEffect(() => {
    if (!playing) return undefined;
    const timer = setInterval(() => tick(count => count + 1), 500);
    return () => clearInterval(timer);
  }, [playing]);
  const whole = take.program.durationSeconds * 1000;
  const elapsed = Math.min(whole, take.elapsedMs + (playing ? performance.now() - at : 0));
  return (
    <div className="director-elapsed">
      <strong>{PLAYBACK[take.playback]}</strong>
      <span role="timer" aria-label="Elapsed time">{clock(elapsed)} of {clock(whole)}</span>
      <Progress value={(elapsed / whole) * 100} aria-label="Elapsed" />
    </div>
  );
}

function FilmStep({ take, at, who, canPlay, busy, onStart, onPress, onEnd }) {
  if (take.state === 'armed') {
    return (
      <>
        <Text size="sm">{nameOf(take.screenId)} is connected. It stays blank until you start, and it never shows buttons. Leave its page open: closing or reloading it interrupts the take.</Text>
        <div className="director-actions">
          <SubmitButton as={Button} type="button" size="md" pending={busy} onClick={onStart}>Start the take</SubmitButton>
          <Button variant="default" size="md" disabled={busy} onClick={onEnd}>Stop this take</Button>
        </div>
      </>
    );
  }
  const complete = take.playback === 'complete';
  const playing = take.playback === 'playing';
  return (
    <>
      <Text size="sm">“{take.program?.title ?? nameOf(take.programId)}” with {who}, on {nameOf(take.screenId)}.</Text>
      {take.program ? <Elapsed take={take} at={at} /> : <Text size="sm">The filming screen does not answer.</Text>}
      {!canPlay && !complete && <Alert color="yellow" title="This page cannot play or pause">
        The take was started in another tab, by somebody else, or before this page was reloaded, and its play and pause key is kept nowhere.
        If the other page is still open, play and pause there. Otherwise the ride stays as it is, {playing ? 'playing' : 'paused'}, until you end the take. To have play and pause again, end it, hand the equipment back and begin a new take.
      </Alert>}
      <div className="director-actions">
        {canPlay && !complete && <SubmitButton as={Button} type="button" size="md" pending={busy} onClick={() => onPress(playing ? 'pause' : 'play')}>{playing ? 'Pause' : 'Play'}</SubmitButton>}
        <Button variant={canPlay && !complete ? 'default' : 'filled'} size="md" disabled={busy} onClick={onEnd}>End the take</Button>
      </div>
    </>
  );
}

function EndStep({ take, who, busy, onEnd, onBack }) {
  const filming = take.state === 'recording';
  const [reason, setReason] = useState(filming ? 'finished' : 'stopped');
  return (
    <>
      <Text size="sm">The filming screen goes blank. The equipment stays with the take until you hand it back in the next step.</Text>
      {filming && <Text size="sm">With at least a minute of heart rate, the ride is added to the workouts of {who}.</Text>}
      <Radio.Group label="Why does it end?" value={reason} onChange={setReason}>
        <Stack gap="xs" mt="xs">
          {REASONS.filter(([value]) => filming || value !== 'finished').map(([value, label]) => <Radio key={value} size="md" value={value} label={label} />)}
        </Stack>
      </Radio.Group>
      <div className="director-actions">
        <SubmitButton as={Button} type="button" size="md" pending={busy} onClick={() => onEnd(reason)}>End the take</SubmitButton>
        <Button variant="default" size="md" disabled={busy} onClick={onBack}>{filming ? 'Keep filming' : 'Back'}</Button>
      </div>
    </>
  );
}

function HandbackStep({ take, elsewhere, busy, onHandback }) {
  const [confirmed, setConfirmed] = useState([]);
  const all = take.receivers.every(id => confirmed.includes(id));
  const sensorsOf = id => (take.sensors ?? []).filter(sensor => sensor.receiverIds.includes(id)).map(sensorName);
  const reason = REASONS.find(([value]) => value === take.end?.reason)?.[1] ?? (take.end && nameOf(take.end.reason));
  return (
    <>
      {take.state === 'interrupted' && <Alert color="yellow" title={`The take was interrupted${take.interruption ? ` at ${time(take.interruption.at)}` : ''}`}>
        {INTERRUPTIONS[take.interruption?.reason] ?? 'The station gave no reason.'} It cannot go on, and its ride is not added to the workouts. Hand the equipment back, then begin a new take.
      </Alert>}
      {take.state === 'ended' && take.end && <Text size="sm">The take ended at {time(take.end.at)}. Reason: {reason}.{elsewhere && ' It was ended on another page.'}</Text>}
      {take.state === 'returning' && <Alert color="yellow" title="The hand-back is not confirmed yet">
        The equipment may already be back home, but the station could not save that for certain. Confirm it once more.
      </Alert>}
      <Checkbox.Group label="Confirm each piece of equipment that goes back home" value={confirmed} onChange={setConfirmed}>
        <Stack gap="xs" mt="xs">
          {take.receivers.map(id => <Checkbox key={id} size="md" value={id} label={nameOf(id)}
            description={sensorsOf(id).length ? `With ${listed(sensorsOf(id))}` : undefined} />)}
        </Stack>
      </Checkbox.Group>
      <Text size="sm" id="director-handback-help">Until everything is confirmed, nothing goes home: these sensors stay without a reading there, also after a restart, and no new take can begin.</Text>
      <div className="director-actions">
        <SubmitButton as={Button} type="button" size="md" pending={busy} blocked={!all} aria-describedby="director-handback-help"
          onClick={onHandback}>Hand back</SubmitButton>
      </div>
    </>
  );
}

function DoneStep({ elsewhere, again, onAgain, onNew }) {
  return (
    <>
      {elsewhere && <Text size="sm">It was handed back on another page.</Text>}
      <Text size="sm">The sensors go to Fitness at home again, and the filming screen and the controller are free.</Text>
      <Text size="sm">{again ? 'To film the same scene from the beginning, start its moment again.' : 'To film a scene from the beginning, start its moment below.'}</Text>
      <div className="director-actions">
        {again && <Button size="md" onClick={() => onAgain(again)}>Do it again</Button>}
        <Button variant={again ? 'default' : 'filled'} size="md" onClick={onNew}>Film another take</Button>
      </div>
    </>
  );
}

const STEPS = {
  choose: [1, 'Choose what is filmed'], equipment: [2, 'Take the equipment'], screen: [3, 'Open the filming screen'],
  film: [4, 'Film'], end: [5, 'End the take'], handback: [6, 'Hand the equipment back'], done: [null, 'The equipment is back home'],
};

/**
 * One recording take, a step at a time. The station holds the take. This page
 * holds only what cannot be asked for again: the access code until the screen
 * has used it, and the play and pause key.
 */
export function Recording({ again, onAgain, onChange }) {
  const working = useRef(false);
  const { data, at, asked, trouble, reload } = useRecording(working);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const [picked, setPicked] = useState({});
  const [review, setReview] = useState(null);
  const [keys, setKeys] = useState(null);
  const [ending, setEnding] = useState(null);
  const [done, setDone] = useState(null);
  const section = useRef(null);
  const heading = useRef(null);
  const within = useRef(false);
  const before = useRef(null);
  const endedHere = useRef(null);

  const take = data?.take ?? null;
  const held = take && keys?.grantId === take.grantId ? keys : null;
  // What was asked before this page's own code was made speaks of an earlier screen.
  const connected = Boolean(held && asked > held.since && take.screen === 'connected');
  let step = 'choose';
  if (take) {
    if (!isLive(take)) step = 'handback';
    else if (ending === take.grantId) step = 'end';
    else if (take.state === 'preparing') step = 'equipment';
    else step = take.state === 'recording' || connected ? 'film' : 'screen';
  } else if (done) step = 'done';
  else if (review) step = 'equipment';

  // A used code is worth nothing: forget it.
  const used = Boolean(held?.code && connected);
  useEffect(() => { if (used) setKeys(current => current && { ...current, code: null }); }, [used]);

  // Another page can end the take or hand it back.
  const { grantId, state } = take ?? {};
  useEffect(() => {
    const last = before.current;
    before.current = grantId ? { grantId, watched: isLive({ state }) || (last?.grantId === grantId && last.watched) } : null;
    if (grantId) { setDone(null); setReview(null); } else if (last) setDone(current => current ?? 'elsewhere');
    if (!grantId || !isLive({ state })) setKeys(null);
  }, [grantId, state]);
  const endedElsewhere = Boolean(before.current?.watched && before.current.grantId === grantId && endedHere.current !== grantId);

  // The pressed button is gone with its step, so the keyboard goes on at the next one.
  useEffect(() => {
    const follow = event => { within.current = Boolean(section.current?.contains(event.target)); };
    document.addEventListener('focusin', follow);
    return () => document.removeEventListener('focusin', follow);
  }, []);
  useEffect(() => {
    if (within.current && !section.current?.contains(document.activeElement)) heading.current?.focus();
  }, [step, state, Boolean(held), Boolean(held?.code)]);

  if (trouble === 'absent') return null;
  if (!data) {
    return trouble !== 'closed' ? null : (
      <Paper withBorder component="section" className="director-recording" aria-labelledby="director-recording-title">
        <h2 id="director-recording-title">Recording</h2>
        <Text size="sm">Recording is set up here but does not answer you. It needs an administrator who has signed in, and it may still be starting. Trying again.</Text>
      </Paper>
    );
  }

  const { participant, instanceId, generation, display } = data;
  const ref = take && { generation: take.generation, takeId: take.takeId };
  /** One command at a time. Whatever comes of it, the station's own state is shown afterwards. */
  const act = async (action, run, refused) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setProblem(null);
    logger.info('director.recording.asked', { action });
    let failure = null;
    try { failure = await run(); } catch (error) {
      logger.warn('director.recording.refused', { action, status: error.status, code: error.code });
      failure = !error.status ? 'The station did not answer, so it may or may not have happened. What is shown here is what the station says now.'
        : [401, 403].includes(error.status) ? 'You are no longer signed in as an administrator.'
          : error.code === 'recording_handback_input_unavailable'
            ? `${listed((error.receivers ?? []).map(nameOf)) || 'A receiver'} does not answer, or could not give its sensors back to home later. Nothing was taken from home. Check that it is on and connected, then try again.`
            : refused;
    }
    const now = await reload();
    onChange?.();
    if (typeof failure === 'function') failure = failure(now);
    setProblem(failure ?? null);
    working.current = false;
    setBusy(false);
  };

  const next = selection => act('review', async () => {
    const takeId = `take-${Date.now().toString(36)}`;
    const seen = await send('presentation', { generation, takeId, programId: selection.program.id });
    if (!seen.ready) return 'This program is no longer approved for filming.';
    setReview({ ...selection, generation, takeId, title: seen.program.title, digest: seen.confirmation.reportDigest });
    return null;
  }, 'The station refused. Check the choices and try again.');

  const acquire = () => act('take', async () => {
    let target = ref;
    if (!target) {
      const { room, program, sensors, takeId, digest } = review;
      target = { generation: review.generation, takeId };
      await send('takes', {
        action: 'reserve-recording', ...target, participantId: participant.id, roomId: room.id, programId: program.id,
        controllerId: room.controllerId, screenId: room.screenId, sourceIds: sensors.map(({ id }) => id), receiverIds: receiversOf(sensors),
        presentationConfirmation: { affirmed: true, reportDigest: digest },
      });
    }
    await send('acquire', target);
    return null;
  }, now => {
    if (!now?.take) setReview(null);
    return now?.take && !isLive(now.take) ? null : 'The station refused. Something changed since you chose: check the list and try again.';
  });

  const code = () => act('code', async () => {
    const { displayToken, controllerToken } = await send('display/bind', { ...ref, screenId: take.screenId, controllerId: take.controllerId });
    setKeys({ grantId: take.grantId, code: displayToken, controller: controllerToken, sequence: 0, since: performance.now() });
    return null;
  }, 'The station gave no code.');

  const start = () => act('start', async () => { await send('start', ref); return null; },
    now => (now?.take?.state === 'armed' ? 'The take did not start. Check that the filming screen is still connected, or show a new access code.' : null));

  const play = action => act(action, async () => {
    const sequence = held.sequence + 1;
    setKeys({ ...held, sequence });
    await press(held.controller, { instanceId, ...ref, screenId: take.screenId, controllerId: take.controllerId, action, sequence });
    return null;
  }, now => {
    if (now?.take?.state !== 'recording') return null;
    // Only the page that gave out the last code can play and pause.
    setKeys(null);
    return 'The station no longer takes play and pause from this page.';
  });

  const end = reason => act('end', async () => {
    endedHere.current = take.grantId;
    await send('end', { ...ref, grantId: take.grantId, reason });
    return null;
  }, 'The station did not end the take. Try again.');

  const handback = () => act('handback', async () => {
    const receipt = await send('handback', { generation: take.generation, grantId: take.grantId, receivers: take.receivers, operatorConfirmed: true });
    if (receipt.verificationRequired) return 'The station could not confirm that everything went home. Confirm it once more.';
    if (receipt.restored) { setDone('here'); return null; }
    const missing = take.receivers.filter(id => !receipt.quietReceivers.includes(id));
    return `Nothing went home yet: ${listed((missing.length ? missing : take.receivers).map(nameOf))} did not confirm. Check that it is on and connected, then hand back again.`;
  }, 'The station refused the hand-back. Nothing is confirmed yet. Try again.');

  const stop = () => { setProblem(null); setEnding(take.grantId); };
  const [number, title] = STEPS[step];
  const who = participant.name;
  const said = { equipment: '', screen: held?.code ? 'Waiting for the filming screen' : '', film: take?.state === 'armed' ? 'The filming screen is connected' : PLAYBACK[take?.playback] ?? '',
    handback: take?.state === 'interrupted' ? 'The take was interrupted' : 'The take has ended' }[step] ?? '';
  return (
    <Paper withBorder component="section" className="director-recording" aria-labelledby="director-recording-title" ref={section}>
      <div>
        <h2 id="director-recording-title">Recording</h2>
        {!take && step === 'choose' && <Text size="sm" c="dimmed">Film a ride with its sensors on a screen of its own.</Text>}
      </div>
      <VisuallyHidden aria-live="polite">{said}</VisuallyHidden>
      {trouble && <Text size="sm" role="alert">{trouble === 'closed' ? 'The station no longer lets this page record. Your sign-in may have ended, or it is restarting. This is the last known state. Trying again.'
        : 'The station does not answer right now. This is the last known state. Trying again.'}</Text>}
      <div className="director-step" key={step}>
        <h3 ref={heading} tabIndex={-1}>{number && <span className="director-step__number">Step {number} of 6. </span>}{title}</h3>
        {problem && <Alert color="red" role="alert" withCloseButton closeButtonLabel="Close" onClose={() => setProblem(null)}>{problem}</Alert>}
        {step === 'choose' && <ChooseStep data={data} picked={picked} setPicked={setPicked} busy={busy} onNext={next} />}
        {step === 'equipment' && <EquipmentStep who={who} busy={busy} onTake={acquire}
          title={review?.title ?? data.programs?.find(({ id }) => id === take?.programId)?.title ?? nameOf(take?.programId)}
          sensors={review?.sensors ?? take?.sensors ?? []} screenId={review?.room.screenId ?? take?.screenId} controllerId={review?.room.controllerId ?? take?.controllerId}
          onBack={take ? undefined : () => setReview(null)} onStop={stop} />}
        {step === 'screen' && <ScreenStep take={take} display={display} code={held?.code} held={Boolean(held)} busy={busy}
          onCode={code} onHide={() => setKeys({ ...held, code: null })} onStop={stop} />}
        {step === 'film' && <FilmStep take={take} at={at} who={who} canPlay={Boolean(held)} busy={busy} onStart={start} onPress={play} onEnd={stop} />}
        {step === 'end' && <EndStep take={take} who={who} busy={busy} onEnd={end} onBack={() => setEnding(null)} />}
        {step === 'handback' && <HandbackStep take={take} elsewhere={endedElsewhere} busy={busy} onHandback={handback} />}
        {step === 'done' && <DoneStep elsewhere={done === 'elsewhere'} again={again} onAgain={onAgain} onNew={() => setDone(null)} />}
      </div>
      {isLive(take) && <Text size="sm" c="dimmed">Keep this page open and the device awake until the take has ended. With no Director page open for two minutes, the take is interrupted.</Text>}
    </Paper>
  );
}
