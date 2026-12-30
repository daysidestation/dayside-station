// Whose Dispatch this is, in Settings: paired as somebody's device, or not yet, with a code to enter on the station.
import { talkTo } from '../lib/stationAddress.js';
import { askToPair, forgetPairing, keepPairing, openStationSession, pairingKey, readStation } from '../modules/Station/stationSession.js';
import { clearItems, listItems } from './outboxStore.js';
import { createSignIn } from './signIn.js';

const ASK_MS = 3000;

/** `memory`, `kept`: the browser's storage. `changed()`: tells the worker, which signs in and delivers. */
export async function pairingSettings(root, { station, memory, kept, changed }) {
  const signIn = createSignIn(memory);
  talkTo({ origin: station, token: signIn.token });
  let timer = null, round = 0;
  const part = (name, text, props = {}) => Object.assign(document.createElement(name), { textContent: text, ...props });
  const say = part('p', '', { role: 'status' });
  const draw = (...parts) => { clearTimeout(timer); round += 1; say.textContent = ''; root.replaceChildren(part('h2', 'This browser'), ...parts, say); };
  const line = (...parts) => { const row = part('div', '', { className: 'line' }); row.append(...parts); return row; };

  async function unpaired() {
    const begin = part('button', 'Pair this browser');
    begin.onclick = () => code().catch(() => { say.textContent = 'Your station did not answer. Try again.'; });
    draw(part('p', 'Not paired. Dispatch uses whoever is signed in to your station in this browser. Paired, it signs in by itself.'), line(begin));
  }

  async function code() {
    const key = await pairingKey();
    const shown = part('b', '');
    const stop = part('button', 'Cancel', { className: 'plain' });
    stop.onclick = unpaired;
    draw(part('p', 'On your station, open Admin, then Household and Screens. Choose this browser there and enter this code.'), Object.assign(part('p', '', { className: 'code' })), line(stop));
    root.querySelector('.code').append(shown);
    const mine = round;
    const ask = async () => {
      try {
        const answer = await askToPair(key);
        if (mine !== round) return;
        if (answer.paired) return paired(true);
        shown.textContent = answer.code;
        say.textContent = '';
      } catch (error) {
        if (mine !== round) return;
        say.textContent = error.status === 403 ? 'Your station does not take pairings from here.' : 'Your station is not answering.';
      }
      if (mine === round) timer = setTimeout(ask, ASK_MS);
    };
    await ask();
  }

  async function paired(fresh) {
    if (fresh) await changed();
    const own = await signIn.open({ again: fresh }).catch(() => undefined);
    const { id } = await readStation();
    const leave = part('button', 'Unpair', { className: 'plain' });
    leave.onclick = async () => {
      const left = (await listItems()).length;
      if (left && leave.dataset.sure !== 'yes') {
        leave.dataset.sure = 'yes';
        leave.textContent = 'Unpair and delete them';
        say.textContent = left === 1 ? 'One thing in the outbox has not been sent.' : `${left} things in the outbox have not been sent.`;
        return;
      }
      await clearItems();
      await forgetPairing();
      await memory.clear();
      // What was shared, the notebooks and the screens were that person's.
      window.localStorage.clear();
      await kept.remove('person');
      await changed();
      await unpaired();
    };
    draw(part('p', own?.user ? `Paired as ${id}. It is signed in as ${own.user}.`
      : own === undefined ? `Paired as ${id}. Your station is not answering now.`
        : `Paired as ${id}, but your station signs nobody in with it. Set its owner under Devices, or pair it again.`), line(leave));
  }

  if ((await readStation().catch(() => null))?.credentialId) await paired(false);
  else await unpaired();
}

/**
 * Paired by the program that set this browser up, with nobody typing a code. That program waits on this computer, at an
 * address it wrote beside the extension's own files. The key is made here and only its public half is handed over.
 */
export async function pairWithInstaller(installer) {
  const { protocol, hostname } = new URL(installer);
  if (protocol !== 'http:' || hostname !== '127.0.0.1') return false;
  const tell = async body => {
    const response = await fetch(installer, { method: 'POST', credentials: 'omit', body: JSON.stringify(body), signal: AbortSignal.timeout(90_000) });
    if (!response.ok) throw new Error('The installer did not answer');
    return response.json();
  };
  const works = await openStationSession({ browser: false }).then(() => true, () => false);
  if (works && !(await tell({ works })).again) return true;
  const { privateKey, publicKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const key = { privateKey, publicKey: btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.exportKey('spki', publicKey)))) };
  const { householdId, credentialId, id } = await tell({ publicKey: key.publicKey });
  const before = await readStation();
  await keepPairing(key, { householdId, credentialId, id });
  const paired = await openStationSession({ browser: false }).then(() => true, () => false);
  if (!paired) await (before ? keepPairing(before, {}) : forgetPairing());
  await tell({ paired });
  return paired;
}
