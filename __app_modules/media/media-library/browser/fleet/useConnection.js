// What this browser knows of its link to the house, and whether the screens
// have answered yet. Both are "not known yet" until something says otherwise:
// a page that has just opened has lost nothing and has heard nothing.
import { useCallback, useEffect, useRef, useState } from 'react';
import { DEVICE_STATE_TOPIC } from '@shared-contracts/media/topics.mjs';
import { observeSocketStatus } from '../../../../../frontend/src/services/observeSocketStatus.js';
import { onReplayComplete, onStatus } from "../net/ws.js";
import { RECONNECTING_GRACE_MS } from "../shell/ReconnectingNote.jsx";

/** How long the page waits for the screens' first answers: also for a server that never says its replay has ended. */
export const REPLAY_WAIT_MS = 1_500;

/**
 * Runs `run` once the page has been seen for `ms` without a break: time asleep or in the background does
 * not count, and a page that is seen again gets the whole of it. Returns what calls it off.
 */
export function afterSeen(run, ms) {
  let timer;
  const count = () => {
    clearTimeout(timer);
    if (!document.hidden) timer = setTimeout(() => { cancel(); run(); }, ms);
  };
  const cancel = () => { clearTimeout(timer); document.removeEventListener('visibilitychange', count); };
  document.addEventListener('visibilitychange', count);
  count();
  return cancel;
}

/** Runs `run` once, when somebody comes back to the page after `ms` have passed. Returns what calls it off. */
export function onReturn(run, ms) {
  const from = Date.now() + ms;
  const back = () => { if (!document.hidden && Date.now() >= from) { cancel(); run(); } };
  const cancel = () => { window.removeEventListener('focus', back); document.removeEventListener('visibilitychange', back); };
  window.addEventListener('focus', back);
  document.addEventListener('visibilitychange', back);
  return cancel;
}

/**
 * 'connecting' until the first open; 'connected'; 'lost' once there has been
 * no link for the grace time, after a drop as at the start. A shorter gap
 * changes nothing on the page. The time counts only while the page is seen: a
 * phone that wakes without its link gets the whole of it to connect again.
 * `onOpen(recovered)` runs on every open report,
 * `onLost()` when a link that was open is lost.
 */
export function useConnection({ onOpen, onLost }) {
  const [connection, setConnection] = useState('connecting');
  const opened = useRef(false);
  const lost = useRef(onLost);
  lost.current = onLost;
  // The gap without a link: null while there is one, else what ends its wait.
  const gap = useRef(null);
  const startWait = useCallback(() => {
    gap.current ??= afterSeen(() => {
      setConnection('lost');
      if (opened.current) lost.current();
    }, RECONNECTING_GRACE_MS);
  }, []);
  const endWait = useCallback(() => { gap.current?.(); gap.current = null; }, []);
  useEffect(() => { startWait(); return endWait; }, [startWait, endWait]);
  useEffect(() => observeSocketStatus(onStatus, (status, recovered) => {
    if (status?.connected === true) {
      opened.current = true;
      endWait();
      setConnection('connected');
      onOpen(recovered);
    } else if (status?.connected === false && opened.current) startWait();
  }), [onOpen, startWait, endWait]);
  return connection;
}

/**
 * How far the page is with the screens' first answers.
 *
 * `settled`: every screen's last report and its first activity read are in, or
 * they had their time. Never false again: a drop or a new screen changes rows,
 * it does not take the page back to its first load.
 *
 * `known`: a link has brought what the server knows of the screens, or had its
 * time to. Until then a screen without a report is one nobody has asked about.
 *
 * `ids` are the screens asked about over the link; `read` says whether each
 * one's activities have been read once, or have failed to be.
 */
export function useFirstAnswers({ connection, ids, idsKnown, read }) {
  const [settled, setSettled] = useState(false);
  const [known, setKnown] = useState(false);
  const [answered, setAnswered] = useState(() => new Set());
  useEffect(() => {
    if (known) return undefined;
    return onReplayComplete(({ topics }) => {
      if (Array.isArray(topics)) setAnswered(previous => new Set([...previous, ...topics]));
    });
  }, [known]);
  // An empty list is not an answer: the screens may still come from the activity directory.
  const heard = idsKnown && ids.length > 0 && ids.every(id => answered.has(DEVICE_STATE_TOPIC(id)));
  const complete = idsKnown && read && (heard || connection === 'lost');
  useEffect(() => { if (heard) setKnown(true); }, [heard]);
  useEffect(() => { if (complete) setSettled(true); }, [complete]);
  // The two waits: for the page, from the first word on the link; for the states, only while there is a link.
  const waiting = idsKnown && !settled && connection !== 'connecting';
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setTimeout(() => setSettled(true), REPLAY_WAIT_MS);
    return () => clearTimeout(timer);
  }, [waiting]);
  const asking = idsKnown && !known && connection === 'connected';
  useEffect(() => {
    if (!asking) return undefined;
    const timer = setTimeout(() => setKnown(true), REPLAY_WAIT_MS);
    return () => clearTimeout(timer);
  }, [asking]);
  return { settled: settled || complete, known: known || heard };
}

/** How long the page waits for a list before it says it could not read it. */
export const LIST_WAIT_MS = 5_000;

/**
 * The same for a read of the catalog, whose answer can come from another machine: it covers a cold
 * library, and the two later tries of a read that met a restarting server (useApiResource.js).
 */
export const READ_WAIT_MS = 15_000;

/** True once `waiting` has lasted `limit`. A new wait or a new `attempt` starts the time again. */
export function useOverdue(waiting, attempt = 0, limit = LIST_WAIT_MS) {
  const [overdue, setOverdue] = useState(null);
  useEffect(() => {
    if (!waiting) { setOverdue(null); return undefined; }
    const timer = setTimeout(() => setOverdue(attempt), limit);
    return () => clearTimeout(timer);
  }, [waiting, attempt, limit]);
  return waiting && overdue === attempt;
}
