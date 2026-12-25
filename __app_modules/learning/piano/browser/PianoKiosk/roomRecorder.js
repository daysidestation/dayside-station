import { useCallback, useEffect, useSyncExternalStore } from 'react';
import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';
import { inDaysideShell } from './pianoPageTools.js';

/**
 * The piano tablet's room recorder, as the page sees it. The app records; the page asks how
 * it is going, so a reload or another screen never touches a recording.
 *
 * One poll serves every reader: slow for the outline on the piano icon, fast while the
 * settings show the level.
 */
const SLOW_MS = 4000;
const FAST_MS = 250;
const NONE = Object.freeze({ available: false, recording: false });

let state = NONE;
let timer = null;
let fast = 0;
const listeners = new Set();
const logger = () => getLogger().child({ component: 'piano-room-recorder' });

function ask(action) {
  // An app from before the recorder has no such tool, and any other browser has no app.
  const tool = inDaysideShell() && window.dayside?.deviceId === 'piano' ? window.dayside.piano?.recorder : null;
  if (!tool) return null;
  try { return tool(action); } catch (error) {
    logger().warn('piano.room-recorder.unreachable', { action, error: error.message });
    return null;
  }
}

function publish(answer) {
  const next = answer ? { ...answer, available: true } : NONE;
  if (JSON.stringify(next) === JSON.stringify(state)) return;
  state = next;
  listeners.forEach((listener) => listener());
}

function poll() {
  clearTimeout(timer);
  publish(ask('status'));
  timer = listeners.size ? setTimeout(poll, fast ? FAST_MS : SLOW_MS) : null;
}

function subscribe(listener) {
  listeners.add(listener);
  if (listeners.size === 1) poll();
  return () => {
    listeners.delete(listener);
    if (!listeners.size) { clearTimeout(timer); timer = null; }
  };
}

const snapshot = () => state;
const isRecording = () => state.recording === true;

/** Only whether it is recording: the header redraws when that changes, not on every poll. */
export function useRoomRecording() {
  return useSyncExternalStore(subscribe, isRecording);
}

/** Everything the settings show, and Start / Stop. `live` asks for the level several times a second. */
export function useRoomRecorder({ live = false } = {}) {
  const current = useSyncExternalStore(subscribe, snapshot);
  useEffect(() => {
    if (!live) return undefined;
    fast += 1;
    poll();
    return () => { fast -= 1; };
  }, [live]);
  const press = useCallback((action) => {
    const answer = ask(action);
    logger().info('piano.room-recorder.pressed', { action, ok: answer?.ok === true, error: answer?.error ?? null, id: answer?.id ?? answer?.last?.id ?? null });
    publish(answer);
    return answer;
  }, []);
  return { ...current, start: useCallback(() => press('start'), [press]), stop: useCallback(() => press('stop'), [press]) };
}
