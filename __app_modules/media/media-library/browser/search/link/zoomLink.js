import { classifyZoom } from '../../../../../../__capabilities/device-dispatch/shared/zoomInvite.mjs';
import { launchFeedback } from '../../meetings/launchFeedback.js';
import { joinZoom, zoomAvailability } from '../../meetings/zoomApi.js';
import { askParent, askStatus, cancelAsk, fetchAskableScreens } from '../../meetings/zoomAskApi.js';
import { linkDestinations } from './linkCandidate.js';
import { fetchShareTargets } from './shareLinkApi.js';

const POLL_MS = 2000;
const reasons = {
  busy: name => `${name} is busy`,
  not_installed: name => `Zoom isn’t installed on ${name}`,
  unavailable: name => `Zoom is unavailable on ${name}`,
};
function sentence({ state, observedInFront, reason }, screen, parent) {
  switch (state) {
    case 'pending':
    case 'unknown': return `Waiting for ${parent} to approve on their phone…`;
    case 'opening': return `Opening Zoom on ${screen}…`;
    case 'launched': return observedInFront ? `Zoom opened on ${screen}` : `Launch sent to ${screen}`;
    case 'failed': return (reasons[reason] ?? (() => 'Couldn’t confirm Zoom opened'))(screen);
    case 'denied': return `${parent} said no`;
    case 'expired':
    case 'closed': return `${parent} didn’t answer in time`;
    case 'recent': return `${screen} was asked a moment ago. Try again in a few seconds.`;
    case 'open': return `${screen} already has a request waiting.`;
    default: return `Couldn’t ask ${parent}`;
  }
}
const waiting = new Set(['pending', 'unknown', 'opening']);
const pause = (ms, signal) => new Promise(resolve => {
  const done = () => { clearTimeout(timer); resolve(); };
  const timer = setTimeout(done, ms);
  signal?.addEventListener('abort', done, { once: true });
});

/** A screen this person may open a meeting on. One launch per invitation: a repeat could open it twice. */
const joinOn = (url, { deviceId, name }) => ({
  id: deviceId, deviceId, name, label: 'Join', says: `Join on ${name}`,
  async send({ onStatus, signal }) {
    onStatus('Opening Zoom…');
    const result = await joinZoom(deviceId, { url, dispatchId: crypto.randomUUID(), signal });
    return { ok: result.status === 'launched', message: launchFeedback(result, name), final: true };
  },
});

/** For a browser that may open nothing itself: a parent approves on their own phone. */
const askFor = (url, screen, parent) => ({
  id: `${screen.id}:${parent.id}`, deviceId: screen.id, name: screen.label, label: `Ask ${parent.name}`, says: `Ask ${parent.name} to open Zoom on ${screen.label}`, cancellable: true,
  async send({ onStatus, signal }) {
    const say = ask => sentence(ask, screen.label, parent.name);
    onStatus(`Asking ${parent.name}…`);
    // The ask itself is not aborted: one that was made has to be withdrawn by its id.
    const made = await askParent(screen.id, { approverId: parent.id, url });
    if (!made.ok) return { ok: false, message: say({ state: { JUST_ASKED: 'recent', ALREADY_OPEN: 'open' }[made.code] }) };
    let ask = { state: 'pending' };
    while (waiting.has(ask.state)) {
      onStatus(say(ask));
      if (!signal.aborted) await pause(POLL_MS, signal);
      if (signal.aborted) {
        // Leaving the page keeps the request; only Cancel withdraws it.
        if (signal.reason === 'cancel') await cancelAsk(screen.id, made.askId);
        return { ok: false, message: 'Request cancelled' };
      }
      ask = await askStatus(screen.id, made.askId);
    }
    return { ok: ask.state === 'launched', message: say(ask), final: ask.state === 'launched' };
  },
});

export default {
  /** The whole text is read, so an invitation beside another link is never previewed as that link. */
  find({ words }) {
    const { kind, url } = classifyZoom(words);
    if (kind === 'other') return null;
    return url ? { url } : { problem: 'Use one direct Zoom meeting or webinar link.' };
  },
  async open({ url, devices, nameOf, signal }) {
    const rooms = linkDestinations(await fetchShareTargets({ signal }), devices, nameOf);
    const open = await Promise.all(rooms.map(async room => (await zoomAvailability(room.deviceId, { signal })).available && room));
    const mine = open.filter(Boolean).map(room => joinOn(url, room));
    return {
      title: 'Zoom invitation',
      // An invitation can hold a passcode, so it is not kept in the list of recent shares.
      remember: false,
      none: 'No screens available for Zoom.',
      screens: mine.length ? mine
        : (await fetchAskableScreens({ signal })).flatMap(screen => screen.parents.map(parent => askFor(url, screen, parent))),
    };
  },
};
