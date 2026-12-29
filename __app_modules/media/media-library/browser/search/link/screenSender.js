// What can go to a screen, and who sends it. A kind of link says whether it
// takes the text, which screens it can reach, and does the sending. Share and
// Media search only ask here: neither knows what a link is or how it opens.
//
//   find({ url, text, words })  -> { url } | { problem } | null
//   open({ url, sent, tabTitle, devices, nameOf, controllerFor, signal })     sent: what a site mapping read (shareInput.js)
//        -> { title, subtitle?, thumbnail?, actions?, hint?, none, remember, replaces?, screens, later?, is? }
//         | { title, choices: [{ url, title, cover }] } | null
//           later: a promise of what was still being looked up (a cover); the screens do not wait for it
//           replaces: true when playing it now ends what a screen has on, so that screen asks first
//           is(item): whether what a screen reports playing is this, which gives that screen a remote
//   recall({ url, sent, tabTitle, controllerFor })   optional: the last answer about it, at once. The same, or undefined
//   screens[].send({ action, onStatus, signal }) -> { ok, message, final? }
//   screens[].deviceId: the screen whose own reports say whether what was sent plays
import { useContext, useEffect, useRef, useState } from 'react';
import { deviceName } from '../../fleet/deviceDisplay.js';
import { FleetContext } from '../../fleet/FleetProvider.jsx';
import { PeekContext } from '../../peek/PeekContext.js';
import mediaLink from './mediaLink.js';
import zoomLink from './zoomLink.js';

// The household's screens arrive one at a time; looking again for each would repeat a slow lookup.
const SETTLE_MS = 150;
// A lookup that failed is asked once more by itself; after that the person can ask.
const AGAIN_MS = 1000;

// First match wins. A kind that must see the text before anything is looked up comes first.
const kinds = [zoomLink, mediaLink];

export function findLink({ url = '', text = '', words = text }) {
  for (const kind of kinds) {
    const found = kind.find({ url, text, words });
    if (found) return { ...found, kind };
  }
  return null;
}

/** `{ state: 'idle'|'checking'|'ready'|'none'|'failed', offer, retry? }` for one link; `retry` comes with `failed`. Looking sends nothing to a screen. */
export function useScreenSender(url, sent = null, tabTitle = null) {
  const fleet = useContext(FleetContext);
  const peek = useContext(PeekContext);
  const live = useRef({});
  live.current = { devices: fleet?.devices ?? [], peek };
  const controllerFor = id => live.current.peek.getController(id);
  // What was found last time shows while it is looked up again, so opening the same link twice draws it once.
  const [found, setFound] = useState(() => {
    const offer = url ? findLink({ url, text: url }).kind.recall?.({ url, sent, tabTitle, controllerFor }) : undefined;
    return offer === undefined ? {} : { url, state: offer ? 'ready' : 'none', offer };
  });
  const [asked, setAsked] = useState(0);
  const loading = Boolean(fleet?.loading);
  const known = live.current.devices.map(device => device.id).join('\n');

  useEffect(() => {
    if (!url || loading) return undefined;
    const ctrl = new AbortController();
    const { signal } = ctrl;
    const settle = next => { if (!signal.aborted) setFound({ url, ...next }); };
    let timer = null, tries = 0;
    const look = () => findLink({ url, text: url }).kind.open({
      url, sent, tabTitle, signal, devices: live.current.devices, nameOf: device => deviceName(device),
      controllerFor,
    }).then(offer => {
      settle({ state: offer ? 'ready' : 'none', offer });
      offer?.later?.then(more => more && settle({ state: 'ready', offer: { ...offer, ...more } }), () => {});
    }, () => {
      if (signal.aborted) return;
      if (!tries++) { timer = setTimeout(look, AGAIN_MS); return; }
      const retry = () => { setFound({}); setAsked(count => count + 1); };
      setFound(was => was.url === url && was.offer ? was : { url, state: 'failed', retry });
    });
    timer = setTimeout(look, SETTLE_MS);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [url, sent, tabTitle, loading, known, asked]);

  if (!url) return { state: 'idle' };
  return found.url === url ? found : { state: 'checking' };
}
