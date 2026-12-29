import React, { useEffect, useRef, useState, useCallback } from 'react';
import { usePresentation } from './usePresentation.js';
import { BeatView, buttons, beatRegistry } from './BeatView.jsx';
import { useRoom } from './useRoom.js';

function primaryAction({ referenceId, beat, poll, canReveal, index, total }) {
  if (referenceId) return ['Return to slide', { type: 'return' }];
  if (!poll && beat.use === 'choice@1' && ['each', 'one'].includes(beat.response))
    return ['Open poll', { type: 'open' }];
  if (poll?.status === 'open') return ['Close poll', { type: 'close', pollId: poll.id }];
  if (canReveal) return ['Reveal answer', { type: 'reveal', pollId: poll.id }];
  return index + 1 === total ? ['Finish lesson', { type: 'end' }] : ['Next slide', { type: 'next' }];
}

function Assignments({ view, send }) {
  const [selected, select] = useState('');
  const people = view.roster.participants;
  if (!people.length || (!view.canHelp && !view.canTakeOver)) return null;
  return (
    <details>
      <summary>Change assignments</summary>
      <div className="lr-line">
        <select aria-label="Participant" value={selected} onChange={(e) => select(e.target.value)}>
          <option value="">Choose a person</option>
          {people.map((p) => (
            <option key={p.participant_id} value={p.participant_id}>
              {p.display.name}
            </option>
          ))}
        </select>
        {selected && view.canHelp && (
          <button onClick={() => send({ type: 'help', participantId: selected })}>
            Help with slides
          </button>
        )}
        {selected && view.canTakeOver && (
          <button onClick={() => send({ type: 'takeover', participantId: selected })}>
            {view.agenda ? 'Take over this meeting · Update Agenda' : 'Make presenter'}
          </button>
        )}
      </div>
    </details>
  );
}

function Reference({ reference, mediaUrl, autoPlay }) {
  const src =
    reference?.code === 'PX' && reference.mode !== 'unavailable' && mediaUrl?.(reference.sourceId);
  return (
    <article className="lr-beat">
      <h2>{reference?.title}</h2>
      {src ? (
        <video src={src} autoPlay={autoPlay} controls playsInline />
      ) : (
        <p>{reference?.material?.text || reference?.reason || 'Source unavailable'}</p>
      )}
    </article>
  );
}

export function RoomScreen({ roomId, ...props }) {
  return <Room key={roomId} roomId={roomId} {...props} />;
}

function Room({
  roomId,
  registry = beatRegistry,
  surface = {},
  client,
  token,
  phone = false,
  waiting,
  onComplete,
  onExit,
  acquireCapture,
  acquireHost,
  SessionPicker,
  avatarUrl,
  CompanionPanel,
  inviteUrl,
  mediaUrl,
}) {
  const { view, notice, send, blocked } = useRoom(client, roomId, token);
  const { warning, transcript } = usePresentation(view, phone ? null : surface, registry);
  const [picking, pick] = useState(false);
  const [cursor, move] = useState(0);
  const listener = useRef();
  const stage = useRef();
  const lastTrack = useRef();
  const focused = useRef(true);
  const ended = view?.ended;
  const done = useRef(false);
  useEffect(() => {
    if (!ended || phone || done.current) return;
    done.current = true;
    onComplete?.({ roomId });
    onExit?.();
  }, [ended, phone, onComplete, onExit, roomId]);
  useEffect(() => {
    if (phone || ended) return;
    const host = acquireHost();
    const blur = () => {
      focused.current = false;
    };
    const focus = () => {
      focused.current = true;
    };
    const release = acquireCapture((intent, device) => {
      if (focused.current && !document.hidden && intent.phase === 'press')
        listener.current?.(intent.action, device);
    });
    const disconnect = ({ gamepad }) =>
      listener.current?.('disconnect', 'gamepad:' + gamepad.index + ':' + gamepad.id);
    window.addEventListener('blur', blur);
    window.addEventListener('focus', focus);
    window.addEventListener('gamepaddisconnected', disconnect);
    return () => {
      window.removeEventListener('blur', blur);
      window.removeEventListener('focus', focus);
      window.removeEventListener('gamepaddisconnected', disconnect);
      release();
      host.release();
    };
  }, [ended, phone, acquireCapture, acquireHost]);
  const capturePicker = useCallback(
    (callback) =>
      acquireCapture((intent, device) => {
        if (!focused.current || document.hidden) return;
        if (intent.action === 'button.rb' && intent.phase === 'press') pick(false);
        else callback(intent, device);
      }),
    [acquireCapture],
  );
  useEffect(() => {
    move(0);
    pick(false);
  }, [view?.index, view?.referenceId, view?.poll?.id]);

  useEffect(() => move(0), [view?.requests?.join(',')]);
  const exit = (
    <button onClick={onExit}>
      {phone ? 'Disconnect' : view?.fixedRoster ? 'Exit' : 'Start · Exit'}
    </button>
  );
  listener.current = (action) => {
    if (action === 'button.start') onExit?.();
  };
  if (ended) return <main className="lr-room">Lesson ended</main>;
  // Without an answer the open lesson stays up, controls off, until a read succeeds.
  if (!view || blocked === 'denied' || blocked === 'gone')
    return (
      <main className="lr-room">
        {blocked === 'denied'
          ? waiting || 'Room access denied'
          : blocked === 'gone'
            ? 'This lesson is no longer open'
            : blocked
              ? 'Reconnecting…'
              : 'Opening lesson…'}
        {exit}
      </main>
    );

  const { beat, poll, roster, roles, referenceId, requests = [], deviceId } = view;
  const name = (id) => roster.participants.find((p) => p.participant_id === id)?.display.name ?? id;
  const [label, primary] = primaryAction(view);
  const open = !warning && poll?.status === 'open' && !referenceId;
  const vote = (choice, deviceId) => {
    if (!deviceId) return;
    if ((poll.attributed || view.fixedRoster) && !roster.bindings[deviceId])
      return !view.fixedRoster && pick(true);
    send({ type: 'vote', deviceId, choice, pollId: poll.id });
  };
  const secondary = [];
  if (!referenceId) {
    for (const pairId of requests) {
      const approve = (participantId) => send({ type: 'approve', pairId, participantId });
      secondary.push(['Approve ' + pairId + ' · Slides only', () => approve()]);
      for (const p of roster.participants)
        secondary.push([
          'Approve ' + pairId + ' · Vote as ' + p.display.name,
          () => approve(p.participant_id),
        ]);
    }
    for (const ref of warning ? [] : view.references)
      secondary.push([
        'Read ' + (ref.title || ref.code),
        (deviceId) => send({ type: 'reference', referenceId: ref.id, deviceId }),
      ]);
    if (!view.fixedRoster && !phone && !view.index && !poll)
      for (const mode of ['anonymous', 'named', 'tally']) {
        if (mode !== view.mode)
          secondary.push([
            'Switch to ' + mode,
            async () => {
              const updated = await send({ type: 'mode', mode });
              if (updated?.mode === mode && mode !== 'anonymous') pick(true);
            },
          ]);
      }
    if (open && !phone && beat.with.options.length > 4)
      beat.with.options
        .slice(4)
        .forEach((option, i) =>
          secondary.push(['Vote ' + (i + 5) + ' · ' + option, (id) => vote(i + 4, id)]),
        );
  }
  const selected = secondary[cursor] ?? secondary[0];
  listener.current = (action, id) => {
    if (action === 'disconnect') {
      if (!view.fixedRoster && !picking && roster.bindings[id]) send({ type: 'release', deviceId: id });
      return;
    }
    if (view.fixedRoster && ['button.start', 'button.lb', 'button.rb'].includes(action)) return;
    if (action === 'button.start') return onExit?.();
    if (action === 'button.lb' && !referenceId) return pick(true);
    if (action === 'button.rt') {
      const tracks = Array.from(stage.current?.querySelectorAll('video,audio') ?? []);
      const media = tracks.find((track) => !track.paused)
        ?? tracks.find((track) => track === lastTrack.current)
        ?? tracks.find((track) => track.hasAttribute('data-narration'))
        ?? tracks[0];
      if (media?.paused) media.play().catch(() => {});
      else media?.pause();
      return;
    }
    if (action === 'button.rb') return !warning && send({ ...primary, deviceId: id });
    if (action === 'button.select') return selected?.[1](id);
    if (action === 'dpad.left' || action === 'dpad.right') {
      if (secondary.length)
        move((i) => (i + secondary.length + (action === 'dpad.left' ? -1 : 1)) % secondary.length);
      return;
    }
    if (action === 'dpad.up' || action === 'dpad.down') {
      stage.current?.scrollBy?.(0, (action === 'dpad.up' ? -1 : 1) * window.innerHeight * 0.45);
      return;
    }
    const choice = buttons.findIndex((key) => action === 'button.' + key.toLowerCase());
    if (open && choice >= 0 && choice < beat.with.options.length) {
      vote(choice, id);
    }
  };
  return (
    <main className={'lr-room' + (phone ? ' lr-phone' : '')} ref={stage}>
      <header>
        <span>
          Slide {view.index + 1} / {view.total}　<progress max={view.total} value={view.index + 1} />
        </span>
        <span>
          {view.mode} {poll && ' · ' + (open ? poll.count + ' votes' : poll.status)}
        </span>
        {Object.entries(roles).map(
          ([id, list]) =>
            list.length > 0 && (
              <strong key={id}>
                {name(id)} · {list.join(', ')}
              </strong>
            ),
        )}
      </header>
      {!phone && Object.keys(roster.bindings).length > 0 && (
        <small>
          {Object.entries(roster.bindings)
            .map(
              ([device, holder]) =>
                (device === 'teacher'
                  ? 'Teacher'
                  : device.startsWith('phone:')
                    ? 'Phone'
                    : 'P' + (Number(device.split(':')[1]) + 1)) +
                ' · ' +
                name(holder),
            )
            .join('　')}
        </small>
      )}
      {picking ? (
        <>
          <SessionPicker
            roster={roster}
            acquireCapture={capturePicker}
            onCommand={send}
            avatarUrl={avatarUrl}
            allowGuest={!view.agenda}
            allowTransfer
          />
          <button className="lr-primary" onClick={() => pick(false)}>
            RB · Done
          </button>
        </>
      ) : (
        <>
          <section className="lr-stage" onPlayCapture={(event) => { lastTrack.current = event.target; }}>
            {warning ? (
              <p role="alert">{warning}</p>
            ) : referenceId ? (
              <Reference autoPlay={!phone} reference={view.reference} mediaUrl={mediaUrl} />
            ) : transcript ? (
              <article className="lr-beat"><strong>Transcript</strong><p>{transcript}</p></article>
            ) : (
              <BeatView
                registry={registry}
                autoPlay={!phone}
                beat={beat}
                poll={poll}
                name={name}
                onVote={open && deviceId && roster.bindings[deviceId] ? (i) => vote(i, deviceId) : null}
              />
            )}
            {!phone && view.invite && (
              <CompanionPanel title="Scan to host" size={144} url={inviteUrl(roomId, view.invite)} />
            )}
          </section>
          {!phone && !warning && !transcript &&
            (referenceId
              ? view.reference?.code === 'PX'
              : (beat.narration || ['audio@1', 'video@1'].includes(beat.use))) && <small>RT · Play / pause</small>}
          {view.mode === 'tally' && (
            <div className="lr-line">
              {Object.entries(view.scores).map(([id, score]) => (
                <strong key={id}>
                  {name(id)} · {score} pts
                </strong>
              ))}
            </div>
          )}
          {open && (
            <div>
              {poll.attributed ? 'Named' : 'Anonymous'} ·{' '}
              {beat.response === 'one' ? 'First response' : 'One vote each'} ·{' '}
              {phone
                ? roster.bindings[deviceId]
                  ? 'Tap to vote as ' + name(roster.bindings[deviceId])
                  : 'Slides only'
                : beat.with.options.length > 4
                  ? 'A / B / X / Y · D-pad ◀ ▶ then Select for 5+'
                  : 'Press the matching button'}
            </div>
          )}
          {selected && (
            <nav className="lr-tools">
              {!phone && (
                <>
                  <button onClick={() => move((cursor + secondary.length - 1) % secondary.length)}>
                    ◀
                  </button>
                  <button onClick={() => move((cursor + 1) % secondary.length)}>▶</button>
                </>
              )}
              {(phone ? secondary : [selected]).map(([text, run], i) => (
                <button key={i} onClick={() => run(deviceId)}>
                  {!phone ? 'Select · ' : ''}
                  {text}
                </button>
              ))}
              {!phone && (
                <small>
                  {cursor + 1} / {secondary.length}
                </small>
              )}
            </nav>
          )}
          <footer>
            <button disabled={!!warning} className="lr-primary" onClick={() => send({ ...primary, deviceId })}>
              {!phone && !view.fixedRoster ? 'RB · ' : ''}
              {label}
            </button>
            {!view.fixedRoster && !phone && !referenceId && (
              <button onClick={() => pick(true)}>LB · Names</button>
            )}
            {!referenceId && <Assignments view={view} send={send} />}
            {exit}
          </footer>
        </>
      )}
      {blocked && <div role="status">Reconnecting…</div>}
      {notice && <div role="alert">{notice}</div>}
    </main>
  );
}
