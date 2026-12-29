// What this browser knows of its link to the house, and whether the screens
// have answered yet. Both are "not known yet" until something says otherwise:
// a page that has just opened has lost nothing and has heard nothing.
import { useEffect, useRef, useState } from 'react';
import { DEVICE_STATE_TOPIC } from '@shared-contracts/media/topics.mjs';
import { observeSocketStatus } from '../../../../../frontend/src/services/observeSocketStatus.js';
import { onReplayComplete, onStatus } from "../net/ws.js";
import { RECONNECTING_GRACE_MS } from "../shell/ReconnectingNote.jsx";

/** How long an open link waits for a server that never says its replay has ended. */
export const REPLAY_WAIT_MS = 1_500;

/**
 * 'connecting' until the first open; 'connected'; 'lost' once an open link
 * drops, or when the first one has not opened within the grace time.
 * `onOpen(recovered)` runs on every open report and `onLost()` on every
 * report of a link that was open and is not.
 */
export function useConnection({ onOpen, onLost }) {
  const [connection, setConnection] = useState('connecting');
  const opened = useRef(false);
  useEffect(() => observeSocketStatus(onStatus, (status, recovered) => {
    if (status?.connected === true) {
      opened.current = true;
      setConnection('connected');
      onOpen(recovered);
    } else if (status?.connected === false && opened.current) {
      setConnection('lost');
      onLost();
    }
  }), [onOpen, onLost]);
  useEffect(() => {
    const timer = setTimeout(() => { if (!opened.current) setConnection('lost'); }, RECONNECTING_GRACE_MS);
    return () => clearTimeout(timer);
  }, []);
  return connection;
}

/**
 * True once everything the server knows of the `ids` has arrived: its replay
 * has ended for each of them, or it had its time to say so, or there is no
 * link to wait for. Never false again: a drop or a new screen changes rows, it
 * does not take the page back to its first load.
 */
export function useStatesSettled({ connection, ids, idsKnown }) {
  const [settled, setSettled] = useState(false);
  const [answered, setAnswered] = useState(() => new Set());
  useEffect(() => {
    if (settled) return undefined;
    return onReplayComplete(({ topics }) => {
      if (Array.isArray(topics)) setAnswered(previous => new Set([...previous, ...topics]));
    });
  }, [settled]);
  // An empty list is not an answer: the screens may still come from the activity directory.
  const complete = idsKnown && ids.length > 0 && ids.every(id => answered.has(DEVICE_STATE_TOPIC(id)));
  useEffect(() => {
    if (settled) return undefined;
    if (complete || connection === 'lost') { setSettled(true); return undefined; }
    if (connection !== 'connected' || !idsKnown) return undefined;
    const timer = setTimeout(() => setSettled(true), REPLAY_WAIT_MS);
    return () => clearTimeout(timer);
  }, [settled, complete, connection, idsKnown]);
  return settled || complete || connection === 'lost';
}
