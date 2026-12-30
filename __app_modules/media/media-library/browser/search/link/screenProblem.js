// Whether a screen could play what was just sent to it. Screens publish the last
// thing they gave up on (`meta.problem`); this waits for one newer than the send.
import { daysideApiResponse } from '@/lib/api.mjs';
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

// A link that will not play is known within seconds; one that is still being fetched after these is on its way.
const LOOKS_MS = [1500, 3000, 6000, 15000];

/** Asks how a share that was taken goes on, and says once when it failed. Returns what stops it. */
export function watchShare(jobId, onFailed) {
  if (!jobId) return () => {};
  let stopped = false, timer = null;
  const look = async (nth) => {
    const answer = await daysideApiResponse(`/api/v1/share/jobs/${encodeURIComponent(jobId)}`).catch(() => null);
    const job = answer?.ok ? await answer.json().catch(() => null) : null;
    if (stopped) return;
    if (job?.state === 'failed' && !job.supersededBy) return onFailed();
    if (!['ready', 'streaming'].includes(job?.state)) next(nth + 1);
  };
  const next = (nth) => { if (nth < LOOKS_MS.length) timer = setTimeout(look, LOOKS_MS[nth], nth); };
  next(0);
  return () => { stopped = true; clearTimeout(timer); };
}
