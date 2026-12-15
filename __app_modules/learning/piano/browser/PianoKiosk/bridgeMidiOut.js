// bridgeMidiOut.js — route immediate and scheduled MIDI OUT through the piano
// page bridge of the DaysideStation Android app (`window.dayside.piano.send`)
// instead of the browser's Web MIDI output handle.
//
// Why: the Web MIDI output handle is the ONE unverified segment of the MIDI
// chain. It goes zombie (send() succeeds, nothing leaves the tablet) and no
// assertion covers it — whereas the app's write path is continuously verified
// by the piano's own echo (its loopback verdict, `outVerified` in every status
// frame). So on the tablet ALL sends take the verified path; off the tablet
// (no page bridge) every send falls back to Web MIDI.

export function pagePiano() {
  return typeof window !== 'undefined' ? window.dayside?.piano : null;
}

let pageVerified = null;
/** Fed by usePianoBridgeNotes from the page bridge's status frames. */
export function setPageVerified(value) { pageVerified = value; }

/** True when the page bridge can carry sends. */
export function bridgeOutUp() {
  return !!pagePiano();
}

/**
 * The app's loopback verdict: did the PIANO echo our probe note?
 *
 * Deliberately separate from bridgeOutUp(). Reachability answers "can I hand
 * bytes to the bridge"; this answers "did the piano receive them". Routing must
 * key on the former: an unverified link must not fall back to Web MIDI, because
 * acquiring Web MIDI is what wedges the shared Android GATT queue (see
 * useWebMidiBLE's bridgeOwnsOut). This is for display and alerting.
 *
 * @returns {boolean|null} null until the first status frame is read.
 */
export function bridgeOutVerified() {
  return pagePiano() ? pageVerified : null;
}

/**
 * Schedule raw MIDI bytes `inMs` from now on the APP's clock (its own process
 * timer — immune to WebView main-thread jank, which is the property score
 * playback needs). False when there is no page bridge, so callers fall back to
 * Web MIDI's timestamped send().
 */
export function bridgeSendMidiAt(bytes, inMs) {
  const piano = pagePiano();
  if (!piano) return false;
  return piano.send(bytes, Math.min(30000, Math.max(0, Math.round(inMs || 0))));
}

/**
 * Fire-and-forget send of raw MIDI bytes through the page bridge. True if the
 * bridge took them (delivery to the piano is then attested by its loopback
 * verdict); false if there is no bridge — the caller falls back to Web MIDI.
 */
export function bridgeSendMidi(bytes) {
  const piano = pagePiano();
  if (!piano) return false;
  return piano.send(bytes, 0);
}
