/** Every control here is Dayside's. LiveKit supplies only the tracks. */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import CheckpointQuizOverlay from '../../browser/lesson/CheckpointQuizOverlay.jsx';
import { GuestClient, createSigner } from '../../../../../__capabilities/connectivity/portable/public.mjs';
import { joinMedia } from './liveMedia.js';

const query = new URLSearchParams(location.search), relayOnly = query.has('relay');

function Tile({ track }) {
  const element = useRef(null);
  useEffect(() => track.attach(element.current), [track.id]);
  return track.kind === 'camera' ? <video ref={element} data-person={track.person} autoPlay playsInline muted={track.own} width="320" /> : !track.own && <audio ref={element} autoPlay />;
}
function useMedia(wanted, credential) {
  const [view, setView] = useState({ state: 'off', tracks: [] }), room = useRef(null), again = useRef(null);
  const [attempt, setAttempt] = useState(0), chosen = useRef({ camera: true, microphone: true });
  useEffect(() => {
    if (!wanted) return undefined;
    let current = true;
    const retry = () => { if (current) again.current = setTimeout(() => setAttempt(value => value + 1), 1000); };
    (async () => {
      const joined = await joinMedia(await credential(), { relayOnly, onChange: next => {
        if (!current) return;
        setView(next);
        if (next.state === 'disconnected') { room.current = null; retry(); }
      } });
      if (!current) return joined.leave();
      room.current = joined;
      // Coming back never turns on what the person turned off.
      await joined.camera(chosen.current.camera); await joined.microphone(chosen.current.microphone);
    })().catch(error => { if (current) { setView({ state: 'unavailable', tracks: [], reason: error.message }); retry(); } });
    return () => { current = false; clearTimeout(again.current); room.current?.leave(); room.current = null; setView({ state: 'off', tracks: [] }); };
  }, [wanted, attempt]);
  useEffect(() => { window.mediaRoute = () => room.current?.route() ?? []; }, []);
  const choose = kind => on => { chosen.current[kind] = on; return room.current?.[kind](on); };
  return { ...view, camera: choose('camera'), microphone: choose('microphone') };
}
function Media({ media }) {
  const mine = kind => media.tracks.find(track => track.own && track.kind === kind && !track.muted);
  return <section aria-label="Video">
    <p data-testid="media">{media.state}</p>
    {media.tracks.map(track => <Tile key={track.id} track={track} />)}
    <button onClick={() => media.camera(!mine('camera'))}>{mine('camera') ? 'Turn camera off' : 'Turn camera on'}</button>
    <button onClick={() => media.microphone(!mine('microphone'))}>{mine('microphone') ? 'Mute' : 'Unmute'}</button>
  </section>;
}

function Recording({ on, agree }) {
  const [mine, setMine] = useState(false);
  const choose = yes => agree(yes).then(() => setMine(yes), () => {});
  return <p>{on && <strong data-testid="recording">Recording </strong>}<button onClick={() => choose(!mine)}>{mine ? 'Stop recording me' : 'Allow recording'}</button></p>;
}
const call = (path, body) => fetch(path, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(response => response.json());

function Learner() {
  const [lesson, setLesson] = useState(null);
  useEffect(() => {
    const read = () => call('/lesson').then(setLesson, () => setLesson(last => last && { ...last, tutor: false }));
    void read();
    const timer = setInterval(read, 250);
    return () => clearInterval(timer);
  }, []);
  // The camera follows the station's word that a tutor is present, and not the media server's.
  const media = useMedia(Boolean(lesson?.tutor), useCallback(() => call('/media'), []));
  if (!lesson) return null;
  return <main>
    <h1>{lesson.title}</h1><p data-testid="position">{lesson.position}</p>
    {lesson.tutor && <p role="status">Your tutor can see and hear you.</p>}
    {/* School's question covers the page. A learner must still be able to stop the camera and the recording. */}
    <aside style={{ position: 'fixed', top: 0, right: 0, zIndex: 100000, background: '#fff', maxWidth: 340 }}>
      <Recording on={lesson.recording} agree={yes => call('/recording', { agree: yes })} />
      <Media media={media} />
    </aside>
    {lesson.checkpoint && <CheckpointQuizOverlay checkpoint={lesson.checkpoint} onRewind={() => {}} onEscape={() => false}
      onAnswer={(checkpointId, itemId, given) => call('/answer', { checkpointId, itemId, given })} />}
  </main>;
}
function Tutor() {
  const [client, setClient] = useState(null), [lesson, setLesson] = useState(null), [note, setNote] = useState('Connecting');
  useEffect(() => { void (async () => {
    const link = Object.fromEntries(new URLSearchParams(location.hash.slice(1)));
    history.replaceState(null, '', location.pathname + location.search);
    const guest = new GuestClient({ installation: link.home, installationKey: link.key, signer: await createSigner(), open: handlers => {
      const socket = new WebSocket(link.relay);
      Object.assign(socket, { onopen: handlers.opened, onmessage: event => handlers.message(event.data), onclose: handlers.closed });
      return { send: text => socket.send(text), close: () => socket.close() };
    } });
    await guest.connect();
    await guest.redeem(link.i, link.s);
    window.guest = guest;
    await guest.subscribe('lesson.watch', 'fractions', null, { onEvent: setLesson, onEnd: code => { setNote(code === 'session_invalid' ? 'This link is no longer active.' : 'This home is offline.'); setClient(null); } });
    setNote('Connected'); setClient(guest);
  })().catch(error => setNote(error.code ?? error.message)); }, []);
  const media = useMedia(Boolean(client), useCallback(() => client.request('tutor.media', 'fractions'), [client]));
  return <main>
    <h1>Tutor</h1><p data-testid="note">{note}</p>
    {client && <><Media media={media} />
      <button onClick={() => client.request('lesson.checkpoint.open', 'fractions', { checkpointId: 'cp-120' }).catch(error => setNote(error.code))}>Ask the question</button>
      <Recording on={lesson?.recording} agree={yes => client.request('recording.agree', 'fractions', yes)} /></>}
    <p data-testid="progress">{lesson?.progress ?? ''}</p>
  </main>;
}
createRoot(document.getElementById('root')).render(location.pathname === '/tutor' ? <Tutor /> : <Learner />);
