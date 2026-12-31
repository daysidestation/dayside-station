import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';

/** How long a share may wait for the stage to open it. */
const ADOPT_MS = 10_000;
const END_RETRY_MS = [1_000, 3_000, 10_000, 30_000];
/**
 * What this page is capturing, by share. A capture is live and cannot travel with a stage item, so the picker leaves it
 * here and the open item takes it up. One that nobody takes up is let go, so a refused opening never leaves a screen filmed.
 */
const captures = new Map();

export const shareRequest = (parent, operation, body = {}, options) =>
  DaysideAPI(`api/v1/homeline/calls/${encodeURIComponent(parent.callId)}/share${operation}`, { ...body, credential: parent.credential }, 'POST', options);

export const letGo = stream => stream.getTracks().forEach(track => track.stop());

/** Tell the station, again if it does not answer. It may be restarting, or the network may be away. */
export function endShare(parent, shareId, tries = 0) {
  return shareRequest(parent, '/end', { shareId }, { keepalive: true }).catch(error => {
    const delay = END_RETRY_MS[tries];
    // An answer of 4xx means that the share or its call is already gone.
    if ((error.status >= 400 && error.status < 500) || delay === undefined) return;
    getLogger().child({ component: 'shared-screen' }).warn('shared-screen.end-failed', { shareId, tries, reason: error.message });
    setTimeout(() => endShare(parent, shareId, tries + 1), delay);
  });
}

/** Stop filming now, whatever the network does, and then end the share. */
export function stopCapture(id) {
  const capture = captures.get(id);
  if (!capture) return;
  clearTimeout(capture.timer);
  captures.delete(id);
  letGo(capture.stream);
  void endShare(capture.parent, id);
}

export function keepCapture({ parent, session, stream }) {
  const { callId: id } = session;
  captures.set(id, { parent, session, stream, timer: setTimeout(() => stopCapture(id), ADOPT_MS) });
}
export const captureOf = id => captures.get(id) ?? null;

/** Holds it while mounted. The release waits a moment, so that a component mounted twice at once keeps it. */
export function adoptCapture(capture) {
  const id = capture.session.callId;
  clearTimeout(capture.timer);
  return () => { capture.timer = setTimeout(() => stopCapture(id), 0); };
}
