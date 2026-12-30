// The part of Dispatch that works without a page: it delivers the outbox and keeps the sign-in.
import { configure } from '../lib/logging/Logger.js';
import { talkTo } from '../lib/stationAddress.js';
import { playLinkOn } from '../../../__app_modules/media/media-library/browser/dispatch.mjs';
import { deliveries } from '../composition/shareDeliveries.js';
import { createDelivery, waits } from './delivery.js';
import { listItems } from './outboxStore.js';
import { createSignIn } from './signIn.js';

/** Starts a link on a screen. The popout kept it because the station did not answer. */
async function playOnScreen({ url, target, name, options }) {
  const { ok, status } = await playLinkOn(url, target, options);
  if (ok) return null;
  if (status === 401 || status >= 500) throw Object.assign(new Error('Not started'), { status });
  return `${name} did not start this.`;
}

const RETRY = 'outbox';

export { pairWithInstaller } from './pairing.js';

/** `station`: the address the person saved. Everything here talks to that one address. */
export function startWorker(browser, station) {
  configure({ websocketEnabled: false, consoleEnabled: false, context: { app: 'dispatch' } });
  const signIn = createSignIn(browser.storage.session);
  talkTo({ origin: station, token: signIn.token });

  /** The number on the button, and a clock for as long as something waits. */
  async function show() {
    const items = await listItems();
    await browser.action.setBadgeText({ text: items.length ? String(items.length) : '' });
    await browser.action.setTitle({ title: items.length ? `Dayside Dispatch, ${items.length} not sent yet` : 'Dayside Dispatch' });
    if (!items.some(waits)) await browser.alarms.clear(RETRY);
    else if (!await browser.alarms.get(RETRY)) await browser.alarms.create(RETRY, { periodInMinutes: 1 });
  }
  const delivery = createDelivery({ deliveries: { ...deliveries, screen: playOnScreen }, signIn, onChange: show,
    remember: person => browser.storage.local.set({ person }) });

  return {
    deliver: () => delivery.run(),
    onAlarm: ({ name }) => (name === RETRY ? delivery.run() : undefined),
    /** Asked for again when another page changed the pairing. */
    signIn: again => signIn.open({ again }),
    show,
  };
}
