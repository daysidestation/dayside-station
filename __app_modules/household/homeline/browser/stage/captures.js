import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';

/** How long a share may wait for the stage to open it. */
const ADOPT_MS = 10_000;
/**
 * What this page is capturing, by share. A capture is live and cannot travel with a stage item, so the picker leaves it
 * here and the open item takes it up. One that nobody takes up is let go, so a refused opening never leaves a screen filmed.
 */
const captures = new Map();

export const shareRequest = (parent, operation, body = {}, options) =>
  DaysideAPI(`api/v1/homeline/calls/${encodeURIComponent(parent.callId)}/share${operation}`, { ...body, credential: parent.credential }, 'POST', options);

export const letGo = stream => stream.getTracks().forEach(track => { track.onended = null; track.stop(); });

function drop(capture) {
  captures.delete(capture.session.callId);
  letGo(capture.stream);
  if (capture.adopted) return; // the stage closed it, and with it the share
  shareRequest(capture.parent, '/end', { shareId: capture.session.callId }, { keepalive: true })
    .catch(error => getLogger().child({ component: 'shared-screen' }).warn('shared-screen.end-failed', { reason: error.message }));
}

export function keepCapture({ parent, session, stream }) {
  const capture = { parent, session, stream, adopted: false };
  capture.timer = setTimeout(() => drop(capture), ADOPT_MS);
  captures.set(session.callId, capture);
}
export const captureOf = id => captures.get(id) ?? null;

/** Holds it while mounted. The release waits a moment, so that a component mounted twice at once keeps it. */
export function adoptCapture(capture) {
  clearTimeout(capture.timer);
  capture.adopted = true;
  return () => { capture.timer = setTimeout(() => drop(capture), 0); };
}
