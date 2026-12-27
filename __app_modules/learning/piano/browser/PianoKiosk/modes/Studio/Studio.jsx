import { useMemo, useState, useEffect, useCallback, useRef } from 'react';
import { Routes, Route, NavLink } from 'react-router-dom';
import getLogger from '../../../../../../../frontend/src/lib/logging/Logger.js';
import { DaysideAPI } from '../../../../../../../frontend/src/lib/api.mjs';
import { usePianoMidi, usePianoMidiNotes } from '../../PianoMidiContext.jsx';
import { usePianoUser } from '../../PianoUserContext.jsx';
import { isPersistentUser } from '../../pianoUser.js';
import { useStudioRecorder } from './useStudioRecorder.js';
import { usePianoActivity } from '../../../PianoActivity.jsx';
import StudioPlay from './StudioPlay.jsx';
import StudioRecordings from './StudioRecordings.jsx';
import StudioPlayback from './StudioPlayback.jsx';
import StudioReviewPrompt from './StudioReviewPrompt.jsx';
import RecordButton from './RecordButton.jsx';

/**
 * Studio mode — a freeform play surface with two tabs:
 *   • Play (index)  — staff + falling-notes waterfall + a touch keyboard, with a
 *                     single stateful Record button (count-up + red blink). Stop
 *                     auto-saves the take.
 *   • Recordings    — review/playback, favourite, and curate saved takes.
 *
 * The recorder and take list live here in the container, not in the views, so a
 * recording keeps capturing while the user flips between tabs.
 */
export function Studio() {
  const logger = useMemo(() => getLogger().child({ component: 'piano-studio' }), []);
  const { connected } = usePianoMidi();
  const { isPlaying } = usePianoMidiNotes();
  const { currentUser } = usePianoUser();
  // Guests can play but can't persist takes (backend 400s /users/guest/studio;
  // audit F1: a guest take was recorded, "kept", and silently lost). Gate BOTH
  // the API base (kills the guaranteed-400 list fetch) and the Record entry
  // point. The always-on MIDI history still captures guest play at household
  // level, so nothing is truly lost by hiding explicit recording.
  const canRecord = isPersistentUser(currentUser);
  // The app records (useStudioRecorder). Playback is played by the app too, and the
  // app drops the piano's echo of what it plays, so Record is safe on every route,
  // the take-playback one included.
  const { available: recorderAvailable, recording, start, stop } = useStudioRecorder();
  const [takes, setTakes] = useState([]);
  const [confirmId, setConfirmId] = useState(null);
  // A stopped take awaiting the user's keep/discard decision (review lifecycle).
  const [pendingTake, setPendingTake] = useState(null);
  const studioBase = canRecord ? `api/v1/piano/users/${currentUser}/studio` : null;

  // Count-up timer while recording (drives the Record button's MM:SS readout).
  const [elapsedMs, setElapsedMs] = useState(0);
  const elapsedSeconds = Math.floor(elapsedMs / 1000);
  usePianoActivity('piano.studio', useMemo(() => ({ recording }), [recording]), 'Studio', undefined, { stays: recording,
    progress: useMemo(() => (recording ? [{ key: 'recording', kind: 'elapsed', unit: 'seconds', direction: 'up',
      current: elapsedSeconds, rate: 1, advancing: true }] : null), [recording, elapsedSeconds]) });
  const recStartRef = useRef(0);
  useEffect(() => {
    if (!recording) { setElapsedMs(0); return undefined; }
    recStartRef.current = Date.now();
    setElapsedMs(0);
    const id = setInterval(() => setElapsedMs(Date.now() - recStartRef.current), 250);
    return () => clearInterval(id);
  }, [recording]);

  const loadTakes = useCallback(async () => {
    if (!studioBase) { setTakes([]); return; }
    try {
      const res = await DaysideAPI(studioBase);
      setTakes(res?.takes ?? []);
    } catch (err) {
      logger.warn('studio.list-failed', { error: err.message });
    }
  }, [logger, studioBase]);

  useEffect(() => { loadTakes(); }, [loadTakes]);

  const saveTake = useCallback(async (take) => {
    if (!studioBase) return;
    try {
      const title = `Take ${new Date().toLocaleString()}`;
      const res = await DaysideAPI(studioBase, {
        title, v: take.v, durationMs: take.durationMs, events: take.events,
      }, 'POST');
      logger.info('studio.save', { id: res?.id, events: take.events.length, v: take.v, untimed: take.untimed });
      await loadTakes();
    } catch (err) {
      logger.error('studio.save-failed', { error: err.message });
    }
  }, [studioBase, logger, loadTakes]);

  // Record toggle: stop holds the take for review (keep/discard) instead of
  // auto-saving, so a fumbled take isn't silently kept. An empty take is dropped.
  const onRecordToggle = useCallback(() => {
    if (recording) {
      const take = stop();
      logger.info('studio.record-stop', { events: take.events.length, durMs: take.durationMs });
      if (take.events.length > 0) setPendingTake(take);
    } else {
      const started = start();
      logger.info('studio.record-start', { started });
    }
  }, [recording, start, stop, logger]);

  // Review decisions on the pending take.
  const onSavePending = useCallback(async () => {
    const take = pendingTake;
    setPendingTake(null);
    if (take) await saveTake(take);
  }, [pendingTake, saveTake]);

  const onDiscardPending = useCallback(() => {
    logger.info('studio.record-discard', { events: pendingTake?.events.length ?? 0 });
    setPendingTake(null);
  }, [pendingTake, logger]);

  const onToggleFavorite = useCallback(async (id, favorite) => {
    if (!studioBase) return;
    try {
      await DaysideAPI(`${studioBase}/${id}`, { favorite }, 'PATCH');
      logger.info('studio.favorite', { id, favorite });
      await loadTakes();
    } catch (err) {
      logger.warn('studio.favorite-failed', { id, error: err.message });
    }
  }, [studioBase, loadTakes, logger]);

  const onDelete = useCallback(async (id) => {
    if (!studioBase) return;
    try {
      await DaysideAPI(`${studioBase}/${id}`, {}, 'DELETE');
      logger.info('studio.delete', { id });
      await loadTakes();
    } catch (err) {
      logger.warn('studio.delete-failed', { id, error: err.message });
    }
  }, [studioBase, loadTakes, logger]);

  return (
    <section className="piano-mode piano-mode--studio">
      <nav className="piano-studio__tabs">
        <NavLink to="" end className={({ isActive }) => `piano-studio__tab${isActive ? ' is-active' : ''}`}>
          Play
        </NavLink>
        <NavLink to="recordings" className={({ isActive }) => `piano-studio__tab${isActive ? ' is-active' : ''}`}>
          Recordings
        </NavLink>
        {(() => {
          if (recording || (canRecord && recorderAvailable)) {
            return <RecordButton recording={recording} elapsedMs={elapsedMs} onToggle={onRecordToggle} />;
          }
          if (!canRecord) return <span className="piano-studio__guest-note">Pick a player to record</span>;
          return <span className="piano-studio__guest-note">Record on the piano</span>;
        })()}
      </nav>

      <Routes>
        <Route index element={<StudioPlay />} />
        <Route
          path="recordings"
          element={(
            <StudioRecordings
              isPlaying={isPlaying}
              connected={connected}
              takes={takes}
              confirmId={confirmId}
              setConfirmId={setConfirmId}
              onToggleFavorite={onToggleFavorite}
              onDelete={onDelete}
            />
          )}
        />
        <Route path="recordings/:id" element={<StudioPlayback />} />
      </Routes>

      <StudioReviewPrompt take={pendingTake} onSave={onSavePending} onDiscard={onDiscardPending} />
    </section>
  );
}

export default Studio;
