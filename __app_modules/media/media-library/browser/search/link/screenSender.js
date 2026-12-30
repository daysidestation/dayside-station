// What can go to a screen, and who sends it. A kind of link says whether it
// takes the text, which screens it can reach, and does the sending. Share and
// Media search only ask here: neither knows what a link is or how it opens.
//
//   find({ url, text, words })  -> { url } | { problem } | null
//   open({ url, sent, tabTitle, devices, readers, own, nameOf, controllerFor, signal })     sent: what a site mapping read (shareInput.js)
//        -> { title, subtitle?, thumbnail?, actions?, hint?, none, remember, replaces?, screens, later?, is? }
//         | { title, choices: [{ url, title, cover }], wall? } | null     wall: the pictures themselves are what to choose by
//           readers: the devices that show pages. own: the id of the person's own computer, when they are at it
//           later: a promise of what was still being looked up (a cover); the screens do not wait for it
//           replaces: true when playing it now ends what a screen has on, so that screen asks first
//           is(item): whether what a screen reports playing is this, which gives that screen a remote
//   plays({ url, sent, tabTitle })   optional: false when this can be told from the address alone, and then nothing is asked at all
//   recall({ url, sent, tabTitle, controllerFor })   optional: the last answer about it, at once. The same, or undefined
//   screens[]: { id, deviceId, name, isDefault?, label?, says?, cancellable?, send }     label: what pressing it says, for an
//        offer with no actions ("Ask Pat"); says: the same in full, for a screen reader
//   screens[].send({ action, onStatus, signal }) -> { ok, message, final? }
//   screens[].deviceId: the screen whose own reports say whether what was sent plays
import { useContext, useEffect, useRef, useState } from 'react';
import { deviceName } from '../../fleet/deviceDisplay.js';
import { FleetContext } from '../../fleet/FleetProvider.jsx';
import { inTime } from '../../shared/waits.jsx';
import { getUser } from '@/lib/auth.js';
import { canPlayOn, deviceWords, ownComputer, readsDocuments } from '../../habits/playDestination.js';
import { PeekContext } from '../../peek/PeekContext.js';
import mediaLink from './mediaLink.js';
import zoomLink from './zoomLink.js';
import { refusalOf } from '../../shared/refusal.js';

// The household's screens arrive one at a time; looking again for each would repeat a slow lookup.
const SETTLE_MS = 150;
// A lookup that failed is asked once more by itself; after that the person can ask.
const AGAIN_MS = 1000;

// First match wins. A kind that must see the text before anything is looked up comes first.
const kinds = [zoomLink, mediaLink];

export function findLink({ url = '', text = '', words = text, source = '' }) {
  for (const kind of kinds) {
    const found = kind.find({ url, text, words, source });
    if (found) return { ...found, kind };
  }
  return null;
}

/** False when the address alone tells that no screen plays it. Then nothing is asked, about screens either. */
export const mayPlay = (url, sent = null, tabTitle = null) => findLink({ url, text: url }).kind.plays?.({ url, sent, tabTitle }) ?? true;

const NOT_KNOWN = Object.freeze({ state: 'none', asked: false });

/** `{ state: 'idle'|'checking'|'ready'|'none'|'failed', offer, retry? }` for one link; `retry` and `error` come with `failed`, and
 * `asked: false` with a `none` that the address alone told. Looking sends nothing to a screen. */
export function useScreenSender(url, sent = null, tabTitle = null) {
  const fleet = useContext(FleetContext);
  const peek = useContext(PeekContext);
  const live = useRef({});
  const devices = fleet?.devices ?? [];
  const readers = devices.filter(device => !device.isLocal && canPlayOn(device, 'document', deviceWords(device, fleet?.registry?.byId)) && readsDocuments(device, fleet?.registry?.byId));
  live.current = { devices, readers, peek };
  const controllerFor = id => live.current.peek.getController(id);
  const plays = Boolean(url) && mayPlay(url, sent, tabTitle);
  // What was found last time shows while it is looked up again, so opening the same link twice draws it once.
  const [found, setFound] = useState(() => {
    const offer = plays ? findLink({ url, text: url }).kind.recall?.({ url, sent, tabTitle, controllerFor }) : undefined;
    return offer === undefined ? {} : { url, state: offer ? 'ready' : 'none', offer };
  });
  const [asked, setAsked] = useState(0);
  const loading = Boolean(fleet?.loading);
  const known = [...devices, null, ...readers].map(device => device?.id).join('\n');

  useEffect(() => {
    if (!plays || loading) return undefined;
    const ctrl = new AbortController();
    const { signal } = ctrl;
    const settle = next => { if (!signal.aborted) setFound({ url, ...next }); };
    let timer = null, tries = 0;
    const look = () => inTime(findLink({ url, text: url }).kind.open({
      url, sent, tabTitle, signal, devices: live.current.devices, readers: live.current.readers,
      own: ownComputer(live.current.devices, getUser()?.username ?? getUser()?.sub)?.id ?? null, nameOf: device => deviceName(device),
      controllerFor,
    }).then(offer => {
      settle({ state: offer ? 'ready' : 'none', offer });
      offer?.later?.then(more => more && settle({ state: 'ready', offer: { ...offer, ...more } }), () => {});
    })).catch((error) => {
      if (signal.aborted) return;
      if (!refusalOf(error) && !tries++) { timer = setTimeout(look, AGAIN_MS); return; }
      const retry = () => { setFound({}); setAsked(count => count + 1); };
      setFound(was => was.url === url && was.offer ? was : { url, state: 'failed', retry, error });
    });
    timer = setTimeout(look, SETTLE_MS);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [url, plays, sent, tabTitle, loading, known, asked]);

  if (!url) return { state: 'idle' };
  if (!plays) return NOT_KNOWN;
  if (found.url === url) return found;
  // Without the devices there is nothing to look with.
  return loading && fleet.unread?.list ? { state: 'failed', retry: fleet.retryList, error: fleet.error } : { state: 'checking' };
}
