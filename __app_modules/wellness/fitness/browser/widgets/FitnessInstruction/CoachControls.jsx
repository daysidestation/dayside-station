import React, { useMemo, useRef, useState } from 'react';
import { Button, Select } from '@/lib/ui';
import { Player } from '../../../../../media/media-library/browser/playback.mjs';
import { usePlayerElementBinding } from '../../audio/usePlayerElementBinding.js';
import { UNSEEN_PLAYLIST_SELECTOR } from '../../audio/fitnessMixDeclaration.js';
import { playlistQueue } from '../../player/panels/playlistQueue.js';
import { RunnerTarget } from './WorkoutRunner.jsx';
import { humanizeSlug } from './workoutRunnerDisplay.js';
import RestTimer from './RestTimer.jsx';

function Music({ id, duck }) {
  const queue = useMemo(() => playlistQueue(id), [id]);
  const player = useRef();
  const [error, setError] = useState(false);
  const asset = `playlist:${id}`;
  const { onMediaRef, startVolume } = usePlayerElementBinding(player, asset, {
    contentSelectors: [asset, UNSEEN_PLAYLIST_SELECTOR], trimSelector: asset,
    sourceGain: duck ? 0.08 : 0.35,
  });
  const play = useMemo(() => ({ volume: startVolume }), [startVolume]);
  return <>
    <div hidden><Player ref={player} auxiliary queue={queue} play={play} onMediaRef={onMediaRef} playerType="audio"
      onError={() => setError(true)} /></div>
    {error && <span role="status">Playlist unavailable. Choose another playlist or continue without music.</span>}
  </>;
}

function Pulse({ contribute, sharing, busy }) {
  const [pulse, setPulse] = useState('');
  const [consent, agree] = useState(false);
  const [sent, setSent] = useState(false);
  if (sharing || sent) return <Button density="compact" onClick={() =>
    contribute({ consent: false }, { withdraw: true })}>Stop sharing pulse</Button>;
  return <details>
    <summary>Share my pulse</summary>
    <p>Only the current coach can see this reading. It clears when you stop sharing, disconnect or change coaches.</p>
    <label>My pulse (bpm)<input className="ds-input" type="number" min="1" max="300" value={pulse}
      onChange={event => setPulse(event.target.value)} /></label>
    <label><input type="checkbox" checked={consent} onChange={event => agree(event.target.checked)} />I agree to share this reading</label>
    <Button density="compact" disabled={busy || !consent || !Number.isInteger(+pulse) || +pulse < 1 || +pulse > 300}
      onClick={() => { setSent(true); contribute({ consent, pulse: Number(pulse) }); agree(false); setPulse(''); }}>Share pulse</Button>
  </details>;
}

function LogSet({ step, direct, busy, video }) {
  const [reps, setReps] = useState(step.reps);
  return <div className="instruct-line">
    {step.reps !== null && <label>Reps completed<input className="ds-input" type="number" min="1" max="500" value={reps}
      onChange={event => setReps(event.target.value)} /></label>}
    <Button density="compact" disabled={busy || (reps !== null && (!Number.isInteger(+reps) || +reps < 1 || +reps > 500))}
      onClick={() => direct({ type: 'log', index: step.index, reps: reps === null ? null : Number(reps) })}>
      {video ? 'Confirm workout performed' : 'Log set'}
    </Button>
  </div>;
}

export default function CoachControls({ view, watching, teaching, direct, contribute, refresh, busy, paused, presenting, narrating }) {
  if (view.kind === 'unavailable') return <p role="alert">Workout changed or unavailable. Restore it in Fitness to continue.</p>;
  const { step, count, total, playlist, playlists, duck, saved, remainingMs } = view;
  const resting = step?.kind === 'rest';
  const stopped = paused || view.paused || view.held;
  return <section aria-label="Workout">
    <strong>{view.title}</strong>
    {view.video ? <span role="status">{saved ? 'Video workout saved in Fitness' : 'Waiting for confirmation'}</span> :
    <div className="instruct-line">
      <progress aria-label="Sets completed" max={total} value={count} />
      <span role="status">{saved ? 'Saved in Fitness' : resting ? 'Rest' : 'In progress'} · {count} of {total} sets</span>
    </div>}
    {!saved && <>
      {resting ? stopped
        ? <p role="timer">Rest paused · {Math.ceil(remainingMs / 1000)} seconds left</p>
        : <RestTimer compact key={step.index} seconds={Math.ceil(remainingMs / 1000)} onDone={refresh} />
        : view.video ? <p>Present the complete video. Confirm only after the participant has done the workout.</p> :
          <p>{view.name || humanizeSlug(step.slug)} · <RunnerTarget step={step} /> {step.load}</p>}
      {direct && <>
        {resting ? <nav aria-label="Rest controls">
          <Button density="compact" disabled={busy} onClick={() => direct({ type: view.paused ? 'resume' : 'pause' })}>
            {view.paused ? 'Resume rest' : 'Pause rest'}
          </Button>
          <Button density="compact" variant="secondary" disabled={busy || view.paused} onClick={() => direct({ type: 'skip' })}>Skip rest</Button>
        </nav> : <LogSet key={step.index} {...{ step, direct, busy }} video={view.video} />}
        <div className="instruct-line">
          <label>Playlist<Select density="compact" disabled={busy} value={playlist}
            onChange={event => direct({ type: 'playlist', id: event.target.value })}>
            <option value="">No music</option>
            {playlists.map(row => <option key={row.id} value={row.id}>{row.title}</option>)}
          </Select></label>
          <label><input type="checkbox" disabled={busy} checked={duck}
            onChange={event => direct({ type: 'duck', enabled: event.target.checked })} />Lower music for narration</label>
        </div>
        {playlist && !paused && playlists.some(p => p.id === playlist) &&
          <Music key={playlist} id={playlist} duck={duck || presenting || narrating} />}
      </>}
    </>}
    <small>Workout capture off · Only performed work counts.</small>
    {watching && !view.reading && <p role="status">Waiting for the learner to share a pulse reading.</p>}
    {view.reading && (!teaching || watching) && <p role="status">Shared pulse · {view.reading.pulse} bpm</p>}
    {view.canShare && contribute && <Pulse key={view.contributionToken} {...{ contribute, busy }} sharing={view.sharing} />}
  </section>;
}
