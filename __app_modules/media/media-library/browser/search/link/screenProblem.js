// Whether a screen could play what was just sent to it. Screens publish the last
// thing they gave up on (`meta.problem`); this waits for one newer than the send.
import mediaLog from '../../logging/mediaLog.js';

export const problemOn = (store, deviceId) => store?.getEntry?.(deviceId)?.snapshot?.meta?.problem ?? null;

const said = (name, { kind }) => kind === 'skipped' ? `${name} couldn’t play this and went on to the next item.`
  : kind === 'library-unavailable' ? `${name} is waiting for the library to answer.`
    : `${name} couldn’t play this. The screen shows what happened.`;

/**
 * @param {object|null} before - the problem the screen had before the send, which says nothing about it
 * @param {(message: string|null) => void} onChange - null: the screen got over it
 * @returns {() => void} stops watching
 */
export function watchScreen({ store, deviceId, name, before, onChange }) {
  if (!store?.subscribeAll) return () => {};
  let told = null;
  const check = () => {
    const now = problemOn(store, deviceId);
    const at = now && now.at !== before?.at ? now.at : null;
    if (at === told) return;
    told = at;
    if (at) mediaLog.remoteProblemReported({ deviceId, kind: now.kind, contentId: null, reason: now.reason ?? null });
    onChange(at ? said(name, now) : null);
  };
  check();
  return store.subscribeAll(check);
}
