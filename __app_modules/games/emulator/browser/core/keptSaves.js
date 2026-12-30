import getLogger from '@/lib/logging/Logger.js';
import { createEmulatorFetch } from '../player/emulatorFetch.js';
import { afterWritesHere, isOpenHere, isTransientSaveFailure, revisionAfter } from './checkpointSession.js';
import { createSaveClient } from './saveClient.js';

const AGAIN_MS = 30_000;
const after = ms => new Promise(resolve => { setTimeout(resolve, ms); });

/** The captures in the order they were played, or null when a person has to choose between them. */
function chainOf(records) {
  const here = new Set(records.map(record => record.captureId));
  const chain = [];
  let next = records.filter(record => !here.has(record.previousCaptureId));
  while (next.length === 1) {
    const [record] = next;
    chain.push(record);
    next = records.filter(other => other.previousCaptureId === record.captureId);
  }
  return chain.length === records.length && !chain.some(record => record.requiresRestoreVerification) ? chain : null;
}

/**
 * Sends the saves that a closed game left on this device, by themselves. While the server does not answer, or the game
 * is open here again, they are tried every 30 seconds. One the server refuses is asked once: the next opening of the
 * game decides about it. The send that a save was played under has ended by now, so nothing is read, only written.
 */
export function createKeptSaves({ client, journal, pause = after }) {
  const refused = new Set();
  let running = null;
  const log = () => getLogger().child({ component: 'emulator-kept-saves' });

  /** Whether something is still waiting for a later round. */
  async function sendGame(key) {
    const chain = chainOf(await journal.list(key));
    if (!chain?.length || refused.has(chain[0].captureId)) return false;
    let revision = revisionAfter(key, chain[0].previousCaptureId) ?? chain[0].expectedRevision;
    for (const record of chain) {
      const result = await client.putCheckpoint(key, { ...record, expectedRevision: revision });
      if (isTransientSaveFailure(result)) return true;
      if (result.status !== 'ok') {
        refused.add(record.captureId);
        log().warn('emulator.kept-saves.refused', { ...key, code: result.code });
        return false;
      }
      revision = result.data.head.revision;
      await journal.acknowledge(key, record.captureId, record.fingerprint);
    }
    log().info('emulator.kept-saves.sent', { ...key, count: chain.length });
    return false;
  }

  async function sendAll() {
    for (;;) {
      let waiting = false;
      for (const key of await journal.keys()) {
        waiting = (isOpenHere(key) || await afterWritesHere(key, () => sendGame(key))) || waiting;
      }
      if (!waiting) return;
      await pause(AGAIN_MS);
    }
  }

  return () => {
    running ??= sendAll()
      .catch(error => log().warn('emulator.kept-saves.failed', { code: error?.code ?? null, error: error?.message }))
      .finally(() => { running = null; });
    return running;
  };
}

let ofThisPage = null;
/** This page's one sender. */
export function sendKeptSaves() {
  if (!ofThisPage) {
    const client = createSaveClient({ fetchImpl: createEmulatorFetch() });
    ofThisPage = createKeptSaves({ client, journal: client.journal });
  }
  return ofThisPage();
}
