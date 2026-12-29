import { useEffect, useRef, useState } from 'react';
import { ACCESS_API } from './accessLinks.js';
import { lockOf } from './accessLock.js';
import { useAccessShell, useReopened } from './accessShell.js';
import { useAccessRead } from './useAccessModel.js';
import { LOG_NAME, REVIEW } from './words.js';

function failureOf(status, code) {
  const kind = status === 409 ? (code === 'read_only_in_off' ? 'off' : 'stale')
    : status === 401 ? 'signedOut' : status === 403 ? 'refused'
      : status === 503 && code === 'contracts_invalid' ? 'contracts'
        : status ? 'unavailable' : 'unreachable';
  return { kind, text: REVIEW.failed[kind] };
}

/** A new assignment's id. The server keeps it, and Remove names it. */
export const newAssignmentId = () => 'assignment.' + (globalThis.crypto?.randomUUID?.() ?? (Date.now() + '.' + Math.random().toString(36).slice(2)));

/** One question to `preview` or `activate`: `{ result }`, or `{ failure }` in the words of the review, `locked` when it closed Access. */
export async function askPolicy(write, route, body) {
  const { status, ok, body: result, locked } = await write(`${ACCESS_API}/${route}`, body);
  return ok ? { result: result ?? {} } : { failure: { ...failureOf(status, result?.code), locked } };
}

/**
 * The household access policy as the editors read it, and one change at a time
 * through preview and publish. The policy is read once for the page.
 *
 * When a change is published the frame is told, once: it reads its summary
 * again, and each part of the page what it had read (useAccessModel.js).
 */
export function usePolicyEditing({ enabled = true, projection } = {}) {
  const { data: read, loading, error, reload } = useAccessRead(enabled ? ACCESS_API : null, LOG_NAME.policy, projection);
  const { saved, write, lock: shared, retry, fresh } = useAccessShell();
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(null);
  const [published, setPublished] = useState(null);
  // That the sign-in had ended is over once Access is open again. Every other failure stays until it is closed.
  useReopened(() => setFailure(now => (now?.locked ? null : now)));
  // The policy that opened a locked Access again is newer than what was read before it, though its revision may be the same
  // (the mode, or what this sign-in may do, has none). It stands here until the policy is read again. An error from before it is over.
  const came = useRef({ fresh, read: null, error: null, mine: false });
  if (came.current.fresh !== fresh) came.current = { fresh, read, error, mine: true };
  const opened = Boolean(came.current.mine && fresh && (!error || error === came.current.error) && (read === came.current.read || fresh.revision > read?.revision));
  const newest = opened ? fresh : read;
  const last = useRef(null);
  if (newest) last.current = newest;
  // What was typed stands on the policy it was typed against, so that stays for as long as Access is locked.
  const data = projection ? newest : newest ?? (shared ? last.current : null);
  const stamp = data ? `${data.householdId}:${data.revision}` : null;
  const live = useRef(stamp);
  live.current = stamp;
  const turn = useRef(0);
  useEffect(() => () => { turn.current += 1; }, []);

  async function send(route, body) {
    const mine = ++turn.current;
    const at = live.current;
    setBusy(true);
    setFailure(null);
    setPublished(null);
    const { result, failure: failed } = await askPolicy(write, route, body);
    // Saved is saved, though this page was left meanwhile: the frame is still there.
    if (route === 'activate' && result) saved();
    if (mine !== turn.current) return null;
    setBusy(false);
    // A preview of a policy that has since been read again describes nothing on screen. A publish is reported whatever else moved.
    if (route === 'preview' && at !== live.current && failed?.kind !== 'unreachable') return null;
    if (result) return result;
    setFailure(failed);
    setPreview(null);
    // A policy or a mode that moved on is read again, so the page shows what is true now.
    if (failed.kind === 'stale' || failed.kind === 'off') reload();
    return null;
  }

  const current = preview && data && preview.revision === data.revision && preview.householdId === data.householdId ? preview : null;
  // After a publish the policy on screen is one revision behind until it has been read again. A change started from it would be refused as stale.
  const settling = Boolean(published && data && data.revision < published.revision);
  const lock = shared ?? lockOf({ data, error: opened ? null : error });
  return {
    error, policy: data ?? null, loading: loading && !data, lock, reload: shared ? retry : reload,
    preview: current, busy, failure, published,
    /** True when a control should not start another change. */
    held: busy || Boolean(current) || settling,
    /** Asks the server what a change would do. Nothing is saved. */
    async review(candidate, about = null) {
      if (!data || settling || lock) return;
      setPreview(null);
      const result = await send('preview', { revision: data.revision, candidate: { ...candidate, householdId: data.householdId } });
      if (result) setPreview({ ...result, candidate, about, revision: data.revision, householdId: data.householdId });
    },
    /** Publishes the change on screen. */
    async publish() {
      if (!current) return;
      const result = await send('activate', { revision: current.revision, digest: current.digest });
      if (!result) return;
      setPreview(null);
      // `from` is the revision the change was made on: what Undo restores.
      setPublished({ revision: result.revision, candidate: current.candidate, from: current.revision });
    },
    cancel() {
      turn.current += 1;
      setBusy(false);
      setPreview(null);
      setFailure(null);
    },
    dismiss() { setFailure(null); setPublished(null); },
  };
}
