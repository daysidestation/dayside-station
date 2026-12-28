import { useCallback, useSyncExternalStore } from 'react';
import {
  advanceAssessment,
  createAssessmentAttempt,
  finalizeAssessmentAttempt,
  markRevealed,
  observeAssessment,
  startAssessmentAttempt, recordStrayPress } from './assessmentAttempt.js';

/**
 * Imperative binding around the pure attempt state machine.
 *
 * The runtime owns subscriptions and clock ticks only. It deliberately has no
 * renderer, HTTP client, or persistence policy; surfaces decide what terminal
 * results are authorized to save.
 */
const heldPitches = (held) => [...(held instanceof Map ? held.keys() : held)];

export function createAssessmentRuntime({ attempt, createAttempt, subscribeMidi, now = () => performance.now(), tickMs = 50, snapshotMs = 50, isCurrent = () => true, onEvent, onTerminal } = {}) {
  const factory = createAttempt || (() => createAssessmentAttempt(attempt));
  let state = attempt?.expectation ? attempt : factory();
  let snapshot = state;
  let disposed = false;
  let midiDispose = null;
  let timer = null;
  let snapshotTimer = null;
  const listeners = new Set();
  const emitSnapshot = () => {
    if (snapshotTimer) globalThis.clearTimeout(snapshotTimer);
    snapshotTimer = null;
    if (disposed || !isCurrent() || snapshot === state) return;
    snapshot = state;
    listeners.forEach((listener) => listener());
  };
  const scheduleSnapshot = () => {
    if (!(snapshotMs > 0)) return emitSnapshot();
    if (!snapshotTimer) snapshotTimer = globalThis.setTimeout(emitSnapshot, snapshotMs);
  };
  const publish = (next, events = [], { immediate = false } = {}) => {
    if (disposed || !isCurrent()) return;
    const previous = state;
    const previousStatus = state.status;
    state = next.status === 'completed' && !next.result ? finalizeAssessmentAttempt(next) : next;
    // Observability consumers need both sides of a transition.  Passing the
    // previous immutable attempt costs the runtime nothing, and lets a surface
    // explain exactly why its rendered cursor moved without guessing from a
    // throttled React snapshot.
    for (const event of events.filter(Boolean)) onEvent?.(event, state, previous);
    const terminal = previousStatus !== state.status && ['completed', 'aborted', 'timeout', 'error'].includes(state.status);
    if (state !== previous) (immediate || terminal ? emitSnapshot() : scheduleSnapshot());
    if (terminal) {
      disconnect();
      onTerminal?.(state.result, state);
    }
  };
  const observe = (event) => {
    if (disposed || !isCurrent()) return { attempt: state, event: { type: 'ignored', reason: 'disposed' }, events: [] };
    if (state.paused) return { attempt: state, event: { type: 'ignored', reason: 'paused' }, events: [] };
    if (Number(state.resumingUntil) > now()) {
      // Keys that go down during the get-ready count are not answers.
      if (event?.held) state = { ...state, heldLast: heldPitches(event.held) };
    }
    if (Number(state.resumingUntil) > now()) return { attempt: state, event: { type: 'ignored', reason: 'resume_countdown' }, events: [] };
    const result = observeAssessment(state, event);
    publish(result.attempt, result.events || [result.event]);
    return { ...result, attempt: state };
  };
  const tick = () => {
    if (disposed || !isCurrent() || state.status !== 'running' || state.paused || Number(state.resumingUntil) > now()) return;
    const result = advanceAssessment(state, now());
    publish(result.attempt, result.events);
  };
  const connect = () => {
    if (disposed || !isCurrent()) return;
    if (!midiDispose && subscribeMidi) midiDispose = subscribeMidi(observe) || (() => {});
    if (!timer && tickMs > 0) timer = globalThis.setInterval(tick, tickMs);
  };
  const disconnect = () => {
    midiDispose?.();
    midiDispose = null;
    if (timer) globalThis.clearInterval(timer);
    timer = null;
  };

  const terminate = (status = 'aborted') => {
    if (state.status === 'prepared' || state.status === 'running') publish(finalizeAssessmentAttempt(state, { status }));
    disconnect();
    return state;
  };
  const pause = () => {
    if (disposed || !['prepared', 'running'].includes(state.status) || state.paused) return state;
    disconnect();
    publish({ ...state, paused: true, pausedAt: now() }, [], { immediate: true });
    return state;
  };
  const resume = ({ delayMs = 0, held = null } = {}) => {
    if (disposed || !['prepared', 'running'].includes(state.status) || !state.paused) return state;
    const resumedAt = now();
    if (state.status === 'prepared') {
      const { paused: _paused, pausedAt: _pausedAt, ...prepared } = state;
      publish({ ...prepared, paused: false }, [], { immediate: true });
      return state;
    }
    const shiftMs = Math.max(0, resumedAt - state.pausedAt) + Math.max(0, Number(delayMs) || 0);
    const { paused: _paused, pausedAt: _pausedAt, ...rest } = state;
    publish({
      ...rest,
      paused: false,
      ...(held ? { heldLast: heldPitches(held), heldFresh: {} } : {}),
      startedAt: Number.isFinite(rest.startedAt) ? rest.startedAt + shiftMs : rest.startedAt,
      lastOnsetAt: Number.isFinite(rest.lastOnsetAt) ? rest.lastOnsetAt + shiftMs : rest.lastOnsetAt,
      pausedDurationMs: (rest.pausedDurationMs ?? 0) + shiftMs,
      resumingUntil: resumedAt + Math.max(0, Number(delayMs) || 0),
    }, [], { immediate: true });
    connect();
    return state;
  };

  return {
    // Imperative callers need the newest state for abort/timeout decisions.
    // React reads the separately published snapshot so high-rate MIDI input
    // cannot force one render per attack.
    getSnapshot: () => state,
    getStoreSnapshot: () => snapshot,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    start(options = {}) {
      if (disposed || state.paused) return state;
      publish(startAssessmentAttempt(state, { time: now(), ...options }), [], { immediate: true });
      if (state.status === 'running') connect();
      return state;
    },
    observe,
    /**
     * Show the learner this note (a hesitation reveal): the take becomes assisted. A run-up still open is closed, so the
     * revealed note is graded as the target's, never swallowed as a lookalike of the run-up.
     */
    reveal(eventId) {
      if (disposed || !['prepared', 'running'].includes(state.status) || eventId == null) return state;
      publish({ ...markRevealed(state, eventId), preludeOpen: false, preludeTentative: null }, [], { immediate: true });
      return state;
    },
    tick,
    reset(options = {}) {
      disconnect();
      state = options.attempt || factory();
      emitSnapshot();
      return state;
    },
    pause,
    resume,
    terminate,
    timeout: () => terminate('timeout'),
    /** End a running take as played so far: what was not reached counts as missed. The stall ended it (`stalled`). */
    finishIncomplete() {
      if (state.status === 'running') state = { ...state, stalled: true };
      return terminate('completed');
    },
    /** End a take that never armed, keeping the press that showed someone tried. */
    finishUnstarted({ midi, time }) {
      if (disposed || state.status !== 'prepared') return state;
      publish(startAssessmentAttempt(state, { time: now() }), [], { immediate: true });
      publish(recordStrayPress(state, { midi, time: time ?? now() }), [], { immediate: true });
      state = { ...state, stalled: true };
      return terminate('completed');
    },
    abort: () => terminate('aborted'),
    dispose() {
      disconnect();
      if (snapshotTimer) globalThis.clearTimeout(snapshotTimer);
      snapshotTimer = null;
      disposed = true;
      listeners.clear();
    },
  };
}

export function useAssessmentRuntime(runtime) {
  const snapshot = useSyncExternalStore(
    useCallback((listener) => runtime.subscribe(listener), [runtime]),
    runtime.getStoreSnapshot,
    runtime.getStoreSnapshot,
  );
  return { snapshot, start: runtime.start, reset: runtime.reset, abort: runtime.abort, timeout: runtime.timeout };
}

export default createAssessmentRuntime;
