// Takes what is in the outbox to the station, in the order it was written, one at a time. It draws nothing: it runs in
// the extension's background worker, so what was sent goes out with the popout closed.
import { daysideApiResponse } from '../lib/api.mjs';
import { listItems, OLD_MS, readItem, removeItem, updateItem } from './outboxStore.js';

const PATIENCE_MS = 45_000;
const later = new Set([408, 425, 429]);
const comesBack = status => !status || status >= 500 || later.has(status);

/** Whose items may go now: `{ person }`, null for nobody. Throws when the station cannot be reached. */
async function whoIsSignedIn(signIn) {
  const own = await signIn.open();
  if (own?.token) return own.user;
  const response = await daysideApiResponse('/api/v1/auth/context', { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw Object.assign(new Error('The station did not answer'), { status: response.status });
  return (await response.json()).user?.sub ?? null;
}

/** Goes out by itself. The others wait for the person. */
export const waits = ({ state }) => state === 'waiting' || state === 'signin';

const inTime = work => {
  let timer;
  return Promise.race([work, new Promise((_, fail) => { timer = setTimeout(fail, PATIENCE_MS, new Error('No answer')); })]).finally(() => clearTimeout(timer));
};

/** `deliveries[to](entry, id)` answers why an entry was refused, or null once the station has it. */
export function createDelivery({ deliveries, signIn, remember = async () => {}, onChange = () => {}, now = Date.now }) {
  let turn = Promise.resolve();

  async function one(item, person) {
    const settle = (state, why = null) => updateItem(item.id, { state, why }).then(() => ({ state, why }));
    if (item.person && item.person !== person) return settle('waiting', `Waits for ${item.person} to be signed in.`);
    if (item.until && now() > item.until) return settle('ask');
    if (now() - item.at > OLD_MS) return settle('refused', 'This is more than four weeks old, so it is not sent any more.');
    const send = () => inTime(deliveries[item.to](item.entry, item.id));
    try {
      const refusal = await send().catch(async error => {
        // The sign-in it had may have ended at home. A new one is asked for once.
        if (error.status !== 401 || !signIn.token() || !(await signIn.open({ again: true }))?.token) throw error;
        return send();
      });
      if (refusal) return settle('refused', refusal);
      await removeItem(item.id);
      return { state: 'sent' };
    } catch (error) {
      if (error.status === 401) return settle('signin');
      if (comesBack(error.status)) return settle('waiting');
      return settle('refused', `Your station did not take this (${error.status}).`);
    }
  }

  async function round() {
    const waiting = (await listItems()).filter(waits);
    if (!waiting.length) return;
    let person;
    try { person = await whoIsSignedIn(signIn); } catch { return; }
    if (!person) return void await Promise.all(waiting.map(({ id }) => updateItem(id, { state: 'signin' })));
    await remember(person);
    for (const { id } of waiting) {
      // Read again: it can be removed while the ones before it go out.
      const item = await readItem(id);
      if (item && (await one(item, person)).state === 'waiting' && !(await readItem(id))?.why) return;   // The station is away again.
    }
  }

  return {
    /** Runs after the round that is under way, so no item is ever sent by two at once. */
    run() {
      turn = turn.catch(() => {}).then(round).finally(onChange);
      return turn;
    },
  };
}
