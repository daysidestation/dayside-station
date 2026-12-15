import { useState, useRef, useMemo, useCallback, useEffect } from 'react';
import getLogger from '../../../../../../../frontend/src/lib/logging/Logger.js';
import { takeToRows } from './studioRecording.js';
import { hasTransport, pianoSeq, loadTake, onTransportFrame, positionAt } from '../../pianoTransport.js';
import { usePianoPlayback } from '../../usePianoPlayback.js';

/** Scrubbing sends at most one seek per this many ms (the last one always goes). */
export const SEEK_THROTTLE_MS = 120;

/** First row at or after `pos`. */
function indexAt(rows, pos) {
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (rows[mid][0] < pos) lo = mid + 1; else hi = mid;
  }
  return lo;
}

/**
 * useStudioPlayback — a transport for a recorded take.
 *
 * The SOUND is played by the Dayside Station app's sequencer (pianoTransport): the page
 * loads the take once and sends play/pause/seek/speed. Notes leave on the app's
 * clock, so nothing the page does (a long frame, a re-render, a GC pause) can move
 * one. The page used to fire every note from requestAnimationFrame, which is why
 * takes sounded uneven on the tablet.
 *
 * The page DRAWS: it follows the app's anchor ({anchorPosMs, anchorEpochMs, speed}
 * from seq.state frames) and writes the take's notes straight into the note store
 * (keyboard, waterfall, theory panel). Drawing is best effort: a late frame draws
 * late, the sound is unaffected. Playback notes never reach the note tap
 * (subscribe), so nothing records or grades them.
 *
 * Without the app's sequencer (a page outside the app, or an app build without
 * piano.seq) the same follower runs on a local clock: visual only, no sound.
 *
 * Seek does not re-sound notes held across the seek point (owner, 2026-12-09); the
 * app restores the pedal there.
 *
 * @param {{id?: string, events: Array, notes: object}} p
 *   `notes` is the live note store (usePianoMidi().notes).
 */
export function useStudioPlayback({ id, events, notes }) {
  const logger = useMemo(() => getLogger().child({ component: 'piano-studio-playback' }), []);
  const { setPlaying: setGlobalPlaying } = usePianoPlayback();
  const rows = useMemo(() => takeToRows(events), [events]);
  const durationMs = rows.length ? rows[rows.length - 1][0] : 0;
  const takeId = `studio:${id ?? 'take'}`;

  const [mode, setMode] = useState(null); // null until loaded: 'bridge' | 'visual'
  const [isPlaying, setIsPlaying] = useState(false);
  const [ended, setEnded] = useState(false);
  const [speed, setSpeedState] = useState(1);

  const positionRef = useRef(0);
  const anchorRef = useRef({ anchorPosMs: 0, anchorEpochMs: 0, speed: 1, playing: false });
  const modeRef = useRef(null);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const notesRef = useRef(notes);
  notesRef.current = notes;

  // What the page has drawn, so it can take it back.
  const drawIdxRef = useRef(0);
  const drawnRef = useRef(new Set());
  const pedalRef = useRef(false);
  const statsRef = useRef(null);

  const send = useCallback((method, arg) => {
    if (modeRef.current !== 'bridge') return null;
    const reply = pianoSeq(method, arg);
    if (!reply?.ok) logger.warn('piano.seq.call-failed', { method, error: reply?.error ?? 'no reply' });
    return reply;
  }, [logger]);

  const clearDrawn = useCallback(() => {
    const store = notesRef.current;
    const now = Date.now();
    drawnRef.current.forEach((n) => { try { store?.noteOff(n, now); } catch { /* ignore */ } });
    drawnRef.current.clear();
    if (pedalRef.current) { store?.sustain(false); pedalRef.current = false; }
  }, []);

  const redrawFrom = useCallback((pos) => {
    clearDrawn();
    drawIdxRef.current = indexAt(rowsRef.current, pos);
  }, [clearDrawn]);

  /** Draws every row due by `pos`, each at the epoch time the app plays it. */
  const drawTo = useCallback((pos) => {
    const store = notesRef.current;
    if (!store) return;
    const all = rowsRef.current;
    const a = anchorRef.current;
    while (drawIdxRef.current < all.length && all[drawIdxRef.current][0] <= pos) {
      const [t, status, d1, d2] = all[drawIdxRef.current];
      const at = Math.round(a.anchorEpochMs + (t - a.anchorPosMs) / (a.speed || 1));
      const type = status & 0xf0;
      if (type === 0x90 && d2 > 0) { store.noteOn(d1, d2, at); drawnRef.current.add(d1); }
      else if (type === 0x80 || type === 0x90) {
        if (drawnRef.current.delete(d1)) store.noteOff(d1, at);
      } else if (type === 0xb0 && d1 === 64) {
        pedalRef.current = d2 >= 64;
        store.sustain(pedalRef.current);
      }
      drawIdxRef.current += 1;
    }
  }, []);

  const reportDisplay = useCallback((reason) => {
    const s = statsRef.current;
    if (!s) return;
    statsRef.current = null;
    logger.info('piano.seq.display', {
      id: takeId, mode: modeRef.current, reason, frames: s.frames, maxGapMs: s.maxGap, gapsOver100: s.over100,
    });
  }, [logger, takeId]);

  // Load the take into the app's sequencer (or settle on visual only).
  useEffect(() => {
    if (!rows.length) { modeRef.current = null; setMode(null); return; }
    let next = 'visual';
    if (hasTransport()) {
      const reply = loadTake(takeId, rows);
      if (reply?.ok && reply.loaded) next = 'bridge';
      else logger.warn('piano.seq.load-failed', { id: takeId, rows: rows.length, error: reply?.error ?? 'no reply' });
    }
    modeRef.current = next;
    setMode(next);
    logger.info('piano.seq.loaded', { id: takeId, mode: next, rows: rows.length, durationMs });
  }, [rows, takeId, durationMs, logger]);

  // Follow the app: its frames are the truth about position and state.
  const seekTimerRef = useRef(null);
  useEffect(() => onTransportFrame((msg) => {
    if (modeRef.current !== 'bridge' || (msg.id != null && msg.id !== takeId)) return;
    if (msg.type === 'seq.ended') {
      logger.info('piano.seq.ended', { id: takeId, reason: msg.reason, ...(msg.summary || {}) });
      return;
    }
    if (msg.type !== 'seq.state') return;
    // While a scrub is still being sent, the app's frames lag the finger.
    if (seekTimerRef.current && !msg.reason && msg.state !== 'ended') return;
    const was = anchorRef.current;
    anchorRef.current = {
      anchorPosMs: msg.anchorPosMs, anchorEpochMs: msg.anchorEpochMs, speed: msg.speed, playing: !!msg.playing,
    };
    if (!msg.playing) {
      positionRef.current = msg.posMs;
      if (was.playing) redrawFrom(msg.posMs);
    }
    setIsPlaying(!!msg.playing);
    if (msg.state === 'ended') { setEnded(true); clearDrawn(); reportDisplay('end'); }
    if (msg.reason) logger.warn('piano.seq.interrupted', { id: takeId, reason: msg.reason, posMs: msg.posMs });
  }), [takeId, logger, redrawFrom, clearDrawn, reportDisplay]);

  // The drawing loop, while playing.
  useEffect(() => {
    if (!isPlaying) return undefined;
    let raf;
    let last = performance.now();
    statsRef.current = statsRef.current || { frames: 0, maxGap: 0, over100: 0 };
    const tick = () => {
      const now = performance.now();
      const gap = now - last;
      last = now;
      const s = statsRef.current;
      if (s) { s.frames += 1; if (gap > s.maxGap) s.maxGap = Math.round(gap); if (gap > 100) s.over100 += 1; }
      const pos = positionAt(anchorRef.current, Date.now(), durationMs);
      positionRef.current = pos;
      drawTo(pos);
      if (modeRef.current === 'visual' && pos >= durationMs) {
        anchorRef.current = { ...anchorRef.current, anchorPosMs: durationMs, playing: false };
        clearDrawn();
        setIsPlaying(false);
        setEnded(true);
        reportDisplay('end');
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying, durationMs, drawTo, clearDrawn, reportDisplay]);

  // The kiosk's keep-alive: a take playing is activity, though no key is pressed.
  useEffect(() => { setGlobalPlaying(isPlaying); }, [isPlaying, setGlobalPlaying]);

  const play = useCallback(() => {
    if (!rows.length || !modeRef.current) return;
    const at = (ended || positionRef.current >= durationMs) ? 0 : positionRef.current;
    if (modeRef.current === 'bridge' && !send('seq.play', { fromMs: at, speed })?.ok) return;
    anchorRef.current = { anchorPosMs: at, anchorEpochMs: Date.now(), speed, playing: true };
    positionRef.current = at;
    redrawFrom(at);
    setEnded(false);
    setIsPlaying(true);
  }, [rows, ended, durationMs, speed, send, redrawFrom]);

  const pause = useCallback(() => {
    send('seq.pause');
    const pos = positionAt(anchorRef.current, Date.now(), durationMs);
    anchorRef.current = { ...anchorRef.current, anchorPosMs: pos, anchorEpochMs: Date.now(), playing: false };
    positionRef.current = pos;
    redrawFrom(pos);
    setIsPlaying(false);
  }, [send, durationMs, redrawFrom]);

  const toggle = useCallback(() => { if (isPlaying) pause(); else play(); }, [isPlaying, play, pause]);

  const lastSeekSentRef = useRef(0);
  const pendingSeekRef = useRef(0);
  const seek = useCallback((ms) => {
    const target = Math.max(0, Math.min(ms, durationMs));
    anchorRef.current = { ...anchorRef.current, anchorPosMs: target, anchorEpochMs: Date.now() };
    positionRef.current = target;
    redrawFrom(target);
    setEnded(false);
    if (modeRef.current !== 'bridge') return;
    // Trailing throttle: a drag sends a seek at most every SEEK_THROTTLE_MS, and the
    // last position always goes.
    pendingSeekRef.current = target;
    if (seekTimerRef.current) return;
    const wait = SEEK_THROTTLE_MS - (Date.now() - lastSeekSentRef.current);
    const fire = () => {
      seekTimerRef.current = null;
      lastSeekSentRef.current = Date.now();
      send('seq.seek', { ms: pendingSeekRef.current });
    };
    if (wait <= 0) fire();
    else seekTimerRef.current = setTimeout(fire, wait);
  }, [durationMs, redrawFrom, send]);

  const stop = useCallback(() => {
    clearTimeout(seekTimerRef.current);
    seekTimerRef.current = null;
    send('seq.stop');
    anchorRef.current = { anchorPosMs: 0, anchorEpochMs: Date.now(), speed: anchorRef.current.speed, playing: false };
    positionRef.current = 0;
    redrawFrom(0);
    setEnded(false);
    setIsPlaying(false);
    reportDisplay('stop');
  }, [send, redrawFrom, reportDisplay]);

  const setSpeed = useCallback((s) => {
    send('seq.speed', { speed: s });
    const now = Date.now();
    const pos = positionAt(anchorRef.current, now, durationMs);
    anchorRef.current = { ...anchorRef.current, anchorPosMs: pos, anchorEpochMs: now, speed: s };
    setSpeedState(s);
  }, [send, durationMs]);

  // Leaving the page stops the app's playback and takes back what was drawn.
  useEffect(() => () => {
    clearTimeout(seekTimerRef.current);
    if (modeRef.current === 'bridge') pianoSeq('seq.stop');
    clearDrawn();
    setGlobalPlaying(false);
  }, [clearDrawn, setGlobalPlaying]);

  return { isPlaying, ended, durationMs, positionRef, speed, mode, play, pause, toggle, stop, seek, setSpeed };
}

export default useStudioPlayback;
