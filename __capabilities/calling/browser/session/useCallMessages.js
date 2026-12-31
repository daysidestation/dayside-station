import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import bus from '../../../../frontend/src/services/WebSocketService.js';
import { emptyStage, newerStage } from '../../portable/stageLedger.mjs';

function initial(session) {
  return { session, stage: session?.stage ?? emptyStage, report: session?.report ?? null, move: null };
}

export function useCallMessages({ session, end }) {
  const [state, setState] = useState(() => initial(session));
  if (state.session !== session) setState(initial(session));
  const outgoing = useMemo(() => ({ number: session?.report?.number ?? 0, latest: null }), [session]);
  // Voice and pictures go on without the station, but no choice and no page turn gets through.
  const [linked, setLinked] = useState(true);
  const listeners = useRef(new Set());
  const listenLevel = useCallback(listener => {
    listeners.current.add(listener);
    return () => { listeners.current.delete(listener); };
  }, []);

  const send = useCallback((type, payload, moveId) => {
    if (!session) return false;
    const { topic, callId, attemptId, peerId } = session;
    const role = end === 'caller' ? 'phone' : 'tv';
    return bus.sendEphemeral({ topic, callId, attemptId, peerId, role, type, payload, ...(moveId && { moveId }) });
  }, [session, end]);

  const sendReport = useCallback(report => {
    outgoing.latest = report;
    outgoing.number += 1;
    return send('report', { ...report, number: outgoing.number });
  }, [send, outgoing]);

  useEffect(() => {
    if (!session) return;
    // A move can land between the HTTP snapshot and this socket's authorization.
    let readPending = true;
    const stopStatus = bus.onStatusChange(({ connected }) => {
      setLinked(connected !== false);
      if (connected) return;
      readPending = true;
      setState(current => current.move ? { ...current, move: null } : current);
    });
    const unsubscribe = bus.subscribe(session.topic, message => {
      // Signaling owns authorization. Wait for its acknowledgment before reading.
      if (message.type === 'homeline-authorize-ack' && message.ok) {
        if (readPending) readPending = !send('stage.read', {});
        // A screen can answer before authorization or while the socket is down.
        if (end === 'called' && outgoing.latest) sendReport(outgoing.latest);
      }
      if (message.callId !== session.callId || message.attemptId !== session.attemptId) return;
      const { type, payload } = message;
      if (type === 'ready' && end === 'called' && outgoing.latest) sendReport(outgoing.latest);
      if (type === 'stage.now') {
        setState(current => {
          const stage = newerStage(current.stage, payload);
          // A late reply can settle its move even when its stage is already obsolete.
          const keepMove = current.move && message.moveId !== current.move.id
            && stage.lead === end && stage.item?.opening === current.move.opening;
          const move = keepMove ? current.move : null;
          return stage === current.stage && move === current.move ? current : { ...current, stage, move };
        });
      }
      if (type === 'level.set' && end === 'called') {
        listeners.current.forEach(listener => listener(payload.id, payload.value));
      }
      if (type === 'report') {
        outgoing.number = Math.max(outgoing.number, payload.number);
        setState(current => payload.number > (current.report?.number ?? -1)
          ? { ...current, report: payload }
          : current);
      }
    });
    return () => {
      unsubscribe();
      stopStatus();
    };
  }, [session, send, end, outgoing, sendReport]);

  const change = useCallback(message => {
    const moveId = message.do === 'place' ? crypto.randomUUID() : undefined;
    if (!send('stage.change', message, moveId)) return false;
    if (message.do === 'place') {
      setState(current => current.stage.lead === end && current.stage.item && current.stage.item.opening === message.opening
        ? { ...current, move: { id: moveId, opening: message.opening, place: message.place } }
        : current);
    }
    return true;
  }, [send, end]);

  const setLevel = useCallback((id, value) => send('level.set', { id, value }), [send]);
  const stage = useMemo(() => state.move ? { ...state.stage, place: state.move.place } : state.stage,
    [state.stage, state.move]);
  return { linked, stage, report: state.report, change, sendReport, setLevel, listenLevel };
}
