import { formatDisplayRange } from '@shared-contracts/media/commands.mjs';
import { isGameId } from '@shared-contracts/media/itemFormat.mjs';

export function buildDispatchUrl({
  deviceId,
  play,
  queue,
  // Something to open: `{ contentId }`, with `page` and `range` for a document (the range being the article's first and
  // last page), and with `player` (a member id, or `nobody`) and `start: 'new'` for a game.
  show = null,
  // The person said yes to replacing what the screen shows. Only a game asks (`ifBusy`).
  replaceOk = false,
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
  // One of the device's screens (status.screens[].id): the station turns that one on and plays there.
  screen = null,
}) {
  if (!deviceId) throw new Error('buildDispatchUrl: deviceId is required');
  if (!dispatchId) throw new Error('buildDispatchUrl: dispatchId is required');
  if (!play && !queue && !show?.contentId) throw new Error('buildDispatchUrl: play, queue or show is required');

  const params = new URLSearchParams();
  if (show?.contentId) {
    params.set('display', show.contentId);
    if (show.page) params.set('page', String(show.page));
    if (show.range) params.set('range', formatDisplayRange(show.range));
    if (isGameId(show.contentId)) {
      params.set('ifBusy', 'ask');
      if (replaceOk) params.set('replaceOk', '1');
      if (show.player) params.set('player', show.player);
      if (show.start) params.set('start', show.start);
    }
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
  if (typeof screen === 'string' && screen) params.set('screen', screen);
  if (typeof installId === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(installId)) params.set('installId', installId);
  return `api/v1/device/${deviceId}/load?${params.toString()}`;
}

export default buildDispatchUrl;
