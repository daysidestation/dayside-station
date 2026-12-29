import { formatDisplayRange } from '@shared-contracts/media/commands.mjs';

export function buildDispatchUrl({
  deviceId,
  play,
  queue,
  // A paged document to open: `{ contentId, page, range }`, the range being the article's first and last page.
  document = null,
  dispatchId,
  shader,
  volume,
  shuffle,
  itemAction,
  // Show briefly (RQ-PLAY-11): shown over the screen's programme, which returns.
  brief = false,
  // Shown on the screen's brief bar ("<title> · from <device>").
  title = null,
  // A Media press is never replayed later behind the person's back: ask the
  // backend to skip its 45s deferred retry (RQ-STEER-07). Retry is explicit.
  manualRetryOnly = false,
  // The phone install the person picked when two are live (phone inbox); the backend
  // refuses an unaddressed play to a phone with two live installs (CHOOSE_PHONE).
  installId = null,
}) {
  if (!deviceId) throw new Error('buildDispatchUrl: deviceId is required');
  if (!dispatchId) throw new Error('buildDispatchUrl: dispatchId is required');
  if (!play && !queue && !document?.contentId) throw new Error('buildDispatchUrl: play, queue or document is required');

  const params = new URLSearchParams();
  if (document?.contentId) {
    params.set('display', document.contentId);
    if (document.page) params.set('page', String(document.page));
    if (document.range) params.set('range', formatDisplayRange(document.range));
  } else if (play) params.set('play', play);
  else {
    params.set('queue', queue);
    params.set('op', 'add');
  }
  params.set('dispatchId', dispatchId);
  if (shader) params.set('shader', shader);
  if (typeof volume === 'number' && Number.isFinite(volume)) params.set('volume', String(volume));
  if (shuffle) params.set('shuffle', '1');
  if (itemAction) params.set('itemAction', JSON.stringify(itemAction));
  if (brief && play) {
    params.set('brief', '1');
    if (typeof title === 'string' && title) params.set('title', title.slice(0, 120));
  }
  if (manualRetryOnly) params.set('deferredRetry', '0');
  if (typeof installId === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(installId)) params.set('installId', installId);
  return `api/v1/device/${deviceId}/load?${params.toString()}`;
}

export default buildDispatchUrl;
