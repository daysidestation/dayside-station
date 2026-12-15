import { useState, useRef, useCallback, useEffect } from 'react';
import { takeDuration, closeOpenNotes, rowsToTake, TAKE_VERSION } from './studioRecording.js';
import { hasTransport, pianoSeq, onTransportFrame } from '../../pianoTransport.js';

/**
 * useStudioRecorder — records a take with the Dayside Station app's recorder.
 *
 * The app stamps every message (notes AND pedal) with the time Android gave it, as
 * it arrives from the piano, so a stalled page cannot drop or move an event. The
 * page used to record the notes it was handed: it lost the pedal, and a note that
 * reached the page more than a second late was stamped late.
 *
 * Notes the app's sequencer plays are not recorded: the app drops the piano's echo
 * of them before the recorder sees it.
 *
 * `available` is false outside the app (or in an app build without piano.seq);
 * there is nothing to record with then.
 */
export function useStudioRecorder() {
  const [recording, setRecording] = useState(false);
  const [lastTake, setLastTake] = useState(null); // { v, events, durationMs, untimed }
  const [interrupted, setInterrupted] = useState(null); // why the app ended a take on its own
  const recordingRef = useRef(false);
  const available = hasTransport();

  // The app ends a take on its own only when the page went away under it ('release'),
  // or it is full; say so rather than leave a count-up running over nothing.
  useEffect(() => onTransportFrame((msg) => {
    if (msg.type !== 'rec.state' || !msg.reason) return;
    setInterrupted(msg.reason);
    if (msg.reason === 'release') { recordingRef.current = false; setRecording(false); }
  }), []);

  const start = useCallback(() => {
    const reply = pianoSeq('rec.start');
    if (!reply?.ok) return false;
    recordingRef.current = true;
    setInterrupted(null);
    setRecording(true);
    return true;
  }, []);

  const stop = useCallback(() => {
    const reply = pianoSeq('rec.stop');
    recordingRef.current = false;
    setRecording(false);
    const stopT = reply?.startEpochMs ? Math.max(0, Date.now() - reply.startEpochMs) : (reply?.durationMs ?? 0);
    const events = closeOpenNotes(rowsToTake(reply?.rows), stopT);
    const take = { v: TAKE_VERSION, events, durationMs: takeDuration(events), untimed: reply?.untimed ?? 0 };
    setLastTake(take);
    return take;
  }, []);

  // Leaving Studio mid-take stops the app's recorder rather than leave it running.
  useEffect(() => () => { if (recordingRef.current) pianoSeq('rec.stop'); }, []);

  return { available, recording, lastTake, interrupted, start, stop };
}

export default useStudioRecorder;
