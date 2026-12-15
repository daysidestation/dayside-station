import { useState, useEffect, useRef, useMemo, useCallback } from 'react';

import { pagePiano, setPageVerified } from './bridgeMidiOut.js';
import { dispatchTransportFrame } from './pianoTransport.js';

// Consecutive speakerOk:false heartbeats (each ~1s) required before flipping
// speakerConnected to false. A single true instantly recovers — only the
// disconnected direction needs debouncing against a transient blip.
const SPEAKER_HYSTERESIS = 3;

/**
 * usePianoBridgeNotes — consumes the note feed of the DaysideStation Android
 * app's midi-bridge (the BLE-MIDI reader on the piano tablet) through the piano
 * page bridge (`window.dayside.piano.subscribe`). On the tablet the browser does
 * not open the Web MIDI INPUT itself (see useWebMidiBLE's acquireInput:false)
 * because a second BLE consumer fights the app for the single connection; this
 * hook is the note-in path there.
 *
 * `unavailable` is true when the page is not inside the piano tablet's app (a
 * laptop with a MIDI keyboard, say). Consumers then read notes over Web MIDI.
 *
 * @param {{ enabled?: boolean, onNote?: (type: 'note_on'|'note_off', note: number, velocity: number) => void }} [opts]
 */
export function usePianoBridgeNotes({ enabled = true, onNote } = {}) {
  const [link, setLink] = useState('idle'); // idle | connecting | connected | reconnecting | closed
  // speakerConnected: whether the Bluetooth speaker the app talks to is up, per
  // the last few status frames. Defaults true (off the tablet nothing reports it).
  const [speakerConnected, setSpeakerConnected] = useState(true);
  const [pageWriteOpen, setPageWriteOpen] = useState(pagePiano() ? false : null);
  const [outVerified, setOutVerified] = useState(null);
  const speakerFalseRunRef = useRef(0);
  const onNoteRef = useRef(onNote);
  onNoteRef.current = onNote;

  useEffect(() => {
    if (!enabled) return undefined;
    let closed = false;
    let timer = null;

    const receive = (msg) => {
      if (msg.type === 'note.on') {
        // `t` = epoch ms of the MIDI event. `ch` (0-based MIDI channel) is
        // optional; without it the rhythm loop is recognised by shape
        // (humanNoteClassifier).
        onNoteRef.current?.('note_on', msg.note, msg.velocity ?? 0, msg.t,
          Number.isInteger(msg.ch) ? msg.ch : undefined);
      } else if (msg.type === 'note.off') {
        onNoteRef.current?.('note_off', msg.note, 0, msg.t);
      } else if (msg.type === 'status' && 'speakerOk' in msg) {
        if (msg.speakerOk) {
          speakerFalseRunRef.current = 0;
          setSpeakerConnected(true);
        } else {
          speakerFalseRunRef.current += 1;
          if (speakerFalseRunRef.current >= SPEAKER_HYSTERESIS) setSpeakerConnected(false);
        }
      }
    };

    const piano = pagePiano();
    if (!piano) return undefined;
    let inputOpen;
    const onFrame = (msg) => {
      if (closed) return;
      // The app's sequencer and recorder report on the same feed.
      if (dispatchTransportFrame(msg)) return;
      if (msg.type === 'status') {
        const verified = typeof msg.outVerified === 'boolean' ? msg.outVerified : null;
        setPageVerified(verified);
        setOutVerified(verified);
        setPageWriteOpen(msg.midiWriteOpen === true);
        if (typeof msg.midiInOpen === 'boolean') {
          if (inputOpen && !msg.midiInOpen) onNoteRef.current?.('reset');
          inputOpen = msg.midiInOpen;
          setLink(inputOpen ? 'connected' : 'reconnecting');
        }
      } else if (msg.type === 'control.change') {
        // `t`: the controller's MIDI event time, so a pedal lines up with the notes it holds.
        onNoteRef.current?.('control_change', msg.controller, msg.value, msg.t, msg.ch);
      } else if (msg.type === 'reset') {
        onNoteRef.current?.('reset');
      }
      receive(msg);
    };
    let unsubscribe;
    const subscribe = () => {
      unsubscribe = piano.subscribe(onFrame);
      if (!unsubscribe) {
        setLink('connecting');
        timer = setTimeout(subscribe, 250);
      } else if (inputOpen === undefined) setLink('connected');
    };
    subscribe();
    return () => {
      closed = true;
      clearTimeout(timer);
      unsubscribe?.();
      setPageVerified(null);
      onNoteRef.current?.('reset');
    };
  }, [enabled]);

  // Off the tablet there is no page bridge, so notes come from Web MIDI.
  const unavailable = enabled && !pagePiano();

  /**
   * Send raw MIDI (in practice: SysEx) to the piano through the page bridge's
   * `send`. This is the ONLY route SysEx has — the tablet WebView is denied Web
   * MIDI SysEx (NotAllowedError on {sysex:true}, verified on Chrome 151), so
   * effect-type changes cannot originate in the browser's own MIDI output no
   * matter how healthy that link is.
   *
   * Returns false when there is no page bridge, so callers can fall back to CC
   * rather than assume delivery. Fire-and-forget beyond that: the piano has no
   * read-back, which is also why `repeat` exists (the JamCorder occasionally
   * drops a BLE→DIN SysEx; re-sending is the documented mitigation).
   */
  const sendSysex = useCallback((bytes, repeat = 1) => {
    const piano = pagePiano();
    if (!piano || !Array.isArray(bytes) || !bytes.length) return false;
    let accepted = true;
    for (let i = 0; i < Math.max(1, Math.min(10, repeat)); i++) {
      if (!piano.send(bytes, i * 30)) accepted = false;
    }
    return accepted;
  }, []);

  return useMemo(
    () => ({ link, unavailable, speakerConnected, sendSysex, pageWriteOpen, outVerified }),
    [link, unavailable, speakerConnected, sendSysex, pageWriteOpen, outVerified],
  );
}

export default usePianoBridgeNotes;
