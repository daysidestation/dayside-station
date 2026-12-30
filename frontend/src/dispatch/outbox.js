// The popout's side of the outbox: keep first, then ask the worker to deliver, and say what became of it.
import { listItems, putItem, readItem, removeItem, updateItem } from './outboxStore.js';

// Most saves are answered well within this. A meal is read by the station first and can take longer.
const WATCH_MS = 9000;
// How long a person can be taken to still want a video to start by itself.
export const PLAY_MS = 120_000;
const AWAY = 'Kept in the outbox. It goes to your station by itself once it answers.';

/** `deliver()` resolves after the worker's round. `person()` is whose this client was last known to be. */
export function createOutbox({ deliver, person, now = Date.now }) {
  async function send(item) {
    const problem = await putItem(item);
    if (problem) return { problem };
    const round = deliver().catch(() => {});
    if (navigator.onLine === false) return { offline: true };
    let timer;
    await Promise.race([round, new Promise(done => { timer = setTimeout(done, WATCH_MS); })]).finally(() => clearTimeout(timer));
    return { left: await readItem(item.id) };
  }

  return {
    /** What a destination's `save` is here: null once the station has it, `{ waiting }`, or a refusal in words. */
    save: to => async (entry, id) => {
      const words = entry.title ?? entry.text ?? '';
      const result = await send({ id, to, entry, title: words.trim().split('\n')[0].slice(0, 200), at: entry.at ?? now(), person: await person(), state: 'waiting' });
      if (result.problem) return result.problem;
      if (result.offline) return { waiting: AWAY };
      const { left } = result;
      if (!left) return null;
      if (left.state === 'refused') {
        // The words are still in front of the person, who can change them and save again.
        await removeItem(id);
        return left.why;
      }
      return { waiting: left.state === 'signin' ? 'Kept in the outbox. Pair this browser in Settings to send it.' : left.why ? `Kept in the outbox. ${left.why}` : AWAY };
    },
    /** A play the station did not answer. It starts by itself for two minutes; after that it needs a press. */
    async keepPlay({ url, target, name, options = {} }) {
      const { startSeconds, ...rest } = options;
      const { problem } = await send({ id: crypto.randomUUID(), to: 'screen', entry: { url, target, name, options: { ...rest, ...(startSeconds && { startSeconds }) } },
        title: options.tabTitle || new URL(url).hostname, at: now(), person: await person(), state: 'waiting', until: now() + PLAY_MS });
      return problem ?? `Your station is not answering. ${name} starts this if it is back within two minutes.`;
    },
    async sendNow(id) {
      const item = await readItem(id);
      if (!item) return;
      // Pressed now, so it is wanted now. A refused entry keeps its id: the station has not taken it.
      await updateItem(id, { state: 'waiting', why: null, ...(item.until && { until: now() + PLAY_MS }) });
      await deliver();
    },
    remove: removeItem,
    list: listItems,
  };
}
