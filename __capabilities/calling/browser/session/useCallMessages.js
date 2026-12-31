import { useCallback, useEffect, useRef, useState } from 'react';
import bus from '../../../../frontend/src/services/WebSocketService.js';
import { emptyStage, newerStage } from '../../portable/stageLedger.mjs';

function initial(session) {
  return { session, stage: session?.stage ?? emptyStage, report: session?.report ?? null, move: null };
}

export function useCallMessages({ session, end }) {
  const [state, setState] = useState(() => initial(session));
  if (state.session !== session) setState(initial(session));
  const reportNumber = useRef(0);

  const send = useCallback((type, payload) => {
    if (!session) return false;
    const { topic, callId, attemptId, peerId } = session;
    const role = end === 'caller' ? 'phone' : 'tv';
    return bus.sendEphemeral({ topic, callId, attemptId, peerId, role, type, payload });
  }, [session, end]);

  useEffect(() => {
    if (!session) return;
    reportNumber.current = session.report?.number ?? 0;
    let readPending = false;
    const stopStatus = bus.onStatusChange(({ connected }) => {
      if (!connected) readPending = true;
    });
    const unsubscribe = bus.subscribe(session.topic, message => {
      // Signaling owns authorization. Wait for its acknowledgment before reading.
      if (message.type === 'homeline-authorize-ack' && message.ok && readPending) {
        readPending = false;
        send('stage.read', {});
      }
      if (message.callId !== session.callId || message.attemptId !== session.attemptId) return;
      const { type, payload } = message;
      if (type === 'stage.now') {
        setState(current => {
          if (payload.number < current.stage.number) return current;
          // A refusal returns the same number and still settles the local move.
          return { ...current, stage: newerStage(current.stage, payload), move: null };
        });
      }
      if (type === 'report') {
        reportNumber.current = Math.max(reportNumber.current, payload.number);
        setState(current => payload.number > (current.report?.number ?? -1)
          ? { ...current, report: payload }
          : current);
      }
    });
    return () => {
      unsubscribe();
      stopStatus();
    };
  }, [session, send]);

  const change = useCallback(message => {
    if (!send('stage.change', message)) return false;
    if (message.do === 'place') {
      setState(current => current.stage.lead === end && current.stage.item && current.stage.item.opening === message.opening
        ? { ...current, move: message.place }
        : current);
    }
    return true;
  }, [send, end]);

  const sendReport = useCallback(report => {
    reportNumber.current += 1;
    return send('report', { ...report, number: reportNumber.current });
  }, [send]);
  const setLevel = useCallback((id, value) => send('level.set', { id, value }), [send]);
  const stage = state.move ? { ...state.stage, place: state.move } : state.stage;
  return { stage, report: state.report, change, sendReport, setLevel };
}
