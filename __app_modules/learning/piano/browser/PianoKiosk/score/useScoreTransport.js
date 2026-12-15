import { useState, useRef, useCallback, useEffect } from 'react';
import getLogger from '../../../../../../frontend/src/lib/logging/Logger.js';
import { hasTransportFeatures, pianoSeq, loadTake, onTransportFrame } from '../pianoTransport.js';

const isNote = (ev) => ev.type === 'note_on' || ev.type === 'note_off';
const NO_FEATURES = [];
/** `{keep: [pitches]}` for the app when the caller named any; a click event or nothing gives none. */
const keepArg = (options) => (Array.isArray(options?.keep) && options.keep.length ? { keep: options.keep } : undefined);

/**
 * Silence at the head of a take loaded into the app's sequencer. The sequencer starts
 * a take the moment it is told to; a start planned on the audio clock (a count-in's
 * last beat) is reached by starting that far INSIDE the pre-roll instead.
 */
export const SEQ_PREROLL_MS = 3000;
/** A frame from the app moves the page's anchor only by less than this; more is a stale frame. */
const MAX_ANCHOR_CORRECTION_MS = 250;

let takeCounter = 0;
const clamp7 = (v) => Math.max(0, Math.min(127, Math.round(Number(v) || 0)));

/** The timeline's note events as sequencer rows [t, status, pitch, velocity], channel 1, after the pre-roll. */
export function timelineToRows(timeline) {
  const rows = [];
  for (const e of timeline || []) {
    if (!isNote(e)) continue;
    const t = SEQ_PREROLL_MS + Math.max(0, Math.round(e.t));
    if (e.type === 'note_on') rows.push([t, 0x90, clamp7(e.note), clamp7(e.velocity ?? 80)]);
    else rows.push([t, 0x80, clamp7(e.note), 0]);
  }
  return rows;
}

/**
 * useScoreTransport — two-plane playback over a flat, time-sorted event list
 * [{t, ...}] (ms from piece start), anchored to performance.now().
 *
 * AUDIO PLANE: note events ({type:'note_on'|'note_off'}) are handed to
 * `onSchedule(ev, dueWallMs, leadMs)` up to `lookaheadMs` BEFORE they are due,
 * so the consumer can send them with Web-MIDI timestamps. Once handed off, the
 * browser's MIDI service dispatches them on time regardless of main-thread
 * jank (2026-07-06 decoupling audit T1/T2).
 *
 * VISUAL PLANE: every event (steps AND notes) fires through `onEvent(ev,
 * dueWallMs)` at musical due time — late is fine, that's just a late frame.
 *
 * The driver is a coarse setInterval — NEVER requestAnimationFrame, which is
 * the OS-throttled clock on the kiosk tablet. A late tick only eats lookahead
 * margin; it cannot delay already-scheduled audio.
 *
 * Pause/seek rewind the schedule index to the fire index so resume re-schedules
 * pending notes with fresh timestamps. Already-dispatched future sends cannot
 * be recalled — the CONSUMER must flush (silence now + panic after the
 * lookahead window; see ScorePlayer's silenceScheduled).
 *
 * APP CLOCK (`appClock: true`, 2026-12-10): when the Dayside Station app offers its sequencer
 * (pianoTransport), the note events are loaded into it once and play on the app's
 * clock; onSchedule is not called and no lookahead window exists. The page's tick
 * still drives the visual plane, anchored to the app's own anchor (seq.state frames).
 * The lookahead path had 7.6% of notes handed over late in a week of score playback
 * (score.playback.stats, to 2026-12-09): a page stall longer than the window moved
 * notes. Without the app, or when it refuses, the lookahead path runs as before.
 * `appClockRequires` names sequencer features the caller needs (e.g. ['keep']): an app
 * without them keeps this run on the page clock. `stop({keep})` / `pause({keep})` leave
 * those pitches sounding on the app clock (the caller releases them).
 * `clock` says which one this run uses ('app' | 'page'); `onAppEnded({reason,
 * summary})` receives the app's timing summary at the end of each app run.
 *
 * Seeking from INSIDE onEvent is supported (the focus-loop wrap): the fire loop
 * detects the anchor change and continues from the new position. onDone fires
 * only after the transport has fully reset itself (timer cleared, playing
 * false), so the callback may synchronously seek() + play() to restart.
 */
export function useScoreTransport({
  timeline, onEvent, onFire, onSchedule, onDone,
  lookaheadMs = 400, tickMs = 100,
  // Ms the run stays open past the last event's due time before onDone. Polish
  // grades its last note at onDone, so ending AT that note's onset gave it no
  // late half of its window: a child a beat-fraction behind always lost the
  // final bar (2026-11-24). Listen keeps 0.
  tailMs = 0,
  appClock = false,
  appClockRequires = NO_FEATURES,
  onAppEnded,
}) {
  const [playing, setPlaying] = useState(false);
  const timelineRef = useRef(timeline); timelineRef.current = timeline || [];
  const onEventRef = useRef(onEvent); onEventRef.current = onEvent;
  const onFireRef = useRef(onFire); onFireRef.current = onFire;
  const onScheduleRef = useRef(onSchedule); onScheduleRef.current = onSchedule;
  const onDoneRef = useRef(onDone); onDoneRef.current = onDone;
  const tailRef = useRef(tailMs); tailRef.current = Number.isFinite(tailMs) && tailMs > 0 ? tailMs : 0;
  const intervalRef = useRef(null);
  const anchorRef = useRef(0);   // wall time corresponding to position 0
  const posRef = useRef(0);      // position while paused (ms)
  const fireIdxRef = useRef(0);  // next event to FIRE (visual, at due time)
  const schedIdxRef = useRef(0); // next event to consider for audio scheduling
  const lastPosRef = useRef(0);  // position at previous tick (tick-gap jitter)
  const onAppEndedRef = useRef(onAppEnded); onAppEndedRef.current = onAppEnded;
  // App clock: the loaded take's id while the app holds this timeline, else null.
  const appTakeRef = useRef(null);
  const [clock, setClock] = useState('page');
  const loggerRef = useRef(null);
  const logger = () => (loggerRef.current ??= getLogger().child({ component: 'piano-score-transport' }));

  const clearTimer = () => { if (intervalRef.current != null) { clearInterval(intervalRef.current); intervalRef.current = null; } };

  const tick = useCallback(() => {
    const tl = timelineRef.current;
    const pos = performance.now() - anchorRef.current;
    const gapMs = pos - lastPosRef.current;
    lastPosRef.current = pos;

    // Audio plane: hand note events to the MIDI service ahead of time.
    if (onScheduleRef.current && !appTakeRef.current) {
      const horizon = pos + lookaheadMs;
      while (schedIdxRef.current < tl.length && tl[schedIdxRef.current].t <= horizon) {
        const ev = tl[schedIdxRef.current];
        if (isNote(ev)) onScheduleRef.current(ev, anchorRef.current + ev.t, ev.t - pos);
        schedIdxRef.current += 1;
      }
    }

    // Visual plane: fire everything due now. A callback may SEEK mid-loop (the
    // focus-loop wrap re-seeks to its in-point from inside onEvent) — seek moves
    // the anchor AND fireIdx, so detect it and restart from the fresh position
    // instead of marching on with the stale one (which would re-fire the wrapped
    // span forever within this tick).
    let posNow = pos;
    while (fireIdxRef.current < tl.length && tl[fireIdxRef.current].t <= posNow) {
      const ev = tl[fireIdxRef.current];
      const anchorBefore = anchorRef.current;
      onFireRef.current?.(ev, posNow - ev.t, gapMs);
      onEventRef.current?.(ev, anchorBefore + ev.t);
      if (anchorRef.current !== anchorBefore) { // callback seeked — index already repositioned
        posNow = performance.now() - anchorRef.current;
        continue;
      }
      fireIdxRef.current += 1;
    }

    if (fireIdxRef.current >= tl.length && posNow >= (tl[tl.length - 1]?.t ?? 0) + tailRef.current) {
      clearTimer();
      posRef.current = 0; fireIdxRef.current = 0; schedIdxRef.current = 0;
      if (appTakeRef.current) pianoSeq('seq.stop');
      setPlaying(false);
      onDoneRef.current?.();
    }
  }, [lookaheadMs]);

  /**
   * Start from the current position. `atPerfMs` (performance.now() domain) puts
   * the current position at that instant instead of now — a count-in planned on
   * the audio clock starts the run on its own last beat even when the timer
   * that calls play() fires late. (Guarded: play is also used as a click handler.)
   */
  const play = useCallback((options) => {
    if (!timelineRef.current.length) return;
    const at = Number.isFinite(options?.atPerfMs) ? options.atPerfMs : performance.now();
    if (appTakeRef.current) {
      // The app starts now, at the position the plan puts there: a start planned later
      // begins that far inside the pre-roll, one a late timer reached (the count-in's go)
      // that far into the music, so sound, cursor and grading share one anchor.
      const ahead = at - performance.now();
      const fromMs = Math.max(0, Math.round(posRef.current + SEQ_PREROLL_MS - ahead));
      if (!pianoSeq('seq.play', { fromMs, speed: 1 })?.ok) {
        logger().warn('piano.score-transport.play-refused', { id: appTakeRef.current });
        appTakeRef.current = null;
        setClock('page');
        schedIdxRef.current = fireIdxRef.current;
      }
    }
    anchorRef.current = at - posRef.current;
    lastPosRef.current = posRef.current;
    clearTimer();
    setPlaying(true);
    intervalRef.current = setInterval(tick, tickMs);
    tick(); // immediate: schedule the first window + fire anything already due
  }, [tick, tickMs]);

  const pause = useCallback((options) => {
    if (appTakeRef.current) pianoSeq('seq.pause', keepArg(options));
    clearTimer();
    posRef.current = performance.now() - anchorRef.current;
    schedIdxRef.current = fireIdxRef.current; // resume re-schedules from the cursor
    setPlaying(false);
  }, []);

  /** Reposition (works while playing or paused). Event at exactly `ms` will fire. */
  const seek = useCallback((ms) => {
    const pos = Math.max(0, ms);
    posRef.current = pos;
    const tl = timelineRef.current;
    const i = tl.findIndex((e) => e.t >= pos);
    fireIdxRef.current = i < 0 ? tl.length : i;
    schedIdxRef.current = fireIdxRef.current;
    anchorRef.current = performance.now() - pos;
    lastPosRef.current = pos; // the next tick's gapMs measures from here, not the pre-seek position
    if (appTakeRef.current) pianoSeq('seq.seek', { ms: pos + SEQ_PREROLL_MS });
  }, []);

  const stop = useCallback((options) => {
    if (appTakeRef.current) pianoSeq('seq.stop', keepArg(options));
    clearTimer();
    posRef.current = 0; fireIdxRef.current = 0; schedIdxRef.current = 0;
    setPlaying(false);
  }, []);

  /** Current musical position in the timeline's millisecond domain. */
  const getPosition = useCallback(() => (
    intervalRef.current != null ? performance.now() - anchorRef.current : posRef.current
  ), []);

  /** performance.now() instant of position 0 while playing, else null. */
  const getAnchorPerfMs = useCallback(() => (intervalRef.current != null ? anchorRef.current : null), []);

  // App clock: load this timeline's notes into the app's sequencer. A timeline swapped
  // while playing is loaded and played on from the same position.
  const timelineForLoad = timeline || null;
  const requiresKey = appClockRequires.join(',');
  useEffect(() => {
    const needs = requiresKey ? requiresKey.split(',') : NO_FEATURES;
    const rows = appClock && hasTransportFeatures(needs) ? timelineToRows(timelineForLoad) : [];
    if (!rows.length) {
      if (appTakeRef.current) pianoSeq('seq.stop');
      appTakeRef.current = null;
      setClock('page');
      return;
    }
    const id = `score:${++takeCounter}`;
    const reply = loadTake(id, rows);
    if (!reply?.ok || !reply.loaded) {
      logger().warn('piano.score-transport.load-failed', { id, rows: rows.length, error: reply?.error ?? 'no reply' });
      appTakeRef.current = null;
      setClock('page');
      return;
    }
    appTakeRef.current = id;
    setClock('app');
    if (intervalRef.current != null) {
      const pos = Math.max(0, performance.now() - anchorRef.current);
      if (!pianoSeq('seq.play', { fromMs: Math.round(pos + SEQ_PREROLL_MS), speed: 1 })?.ok) {
        appTakeRef.current = null;
        setClock('page');
        schedIdxRef.current = fireIdxRef.current;
      }
    }
  }, [appClock, requiresKey, timelineForLoad]);

  // App clock: follow the app's anchor (small corrections only) and pass on its summary.
  useEffect(() => onTransportFrame((msg) => {
    const id = appTakeRef.current;
    if (!id || msg.id !== id) return;
    if (msg.type === 'seq.ended') {
      onAppEndedRef.current?.({ reason: msg.reason, summary: msg.summary });
      return;
    }
    if (msg.type !== 'seq.state' || !msg.playing || intervalRef.current == null) return;
    if (!Number.isFinite(msg.anchorEpochMs) || !Number.isFinite(msg.anchorPosMs)) return;
    const epochToPerf = Date.now() - performance.now();
    const appAnchor = (msg.anchorEpochMs - epochToPerf) - (msg.anchorPosMs - SEQ_PREROLL_MS);
    if (Math.abs(appAnchor - anchorRef.current) < MAX_ANCHOR_CORRECTION_MS) anchorRef.current = appAnchor;
  }), []);

  useEffect(() => () => {
    clearTimer();
    if (appTakeRef.current) pianoSeq('seq.stop');
    appTakeRef.current = null;
  }, []);
  return { playing, play, pause, seek, stop, getPosition, getAnchorPerfMs, lookaheadMs, clock };
}

export default useScoreTransport;
