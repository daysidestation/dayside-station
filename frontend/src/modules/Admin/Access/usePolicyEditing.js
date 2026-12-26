import { useEffect, useRef, useState } from 'react';
import { daysideApiResponse } from '../../../lib/api.mjs';
import { ACCESS_API } from './accessLinks.js';
import { useAccessRead } from './useAccessModel.js';

/** How long the server keeps the read model: a published change shows in it after this. */
export const MODEL_KEPT_MS = 5500;

/**
 * Why the policy cannot be changed from here, or null when it can.
 * `{ reason, text, retry? }`. The server refuses the same things; this says so before anybody tries.
 */
export function lockOf({ data, error }) {
  if (error) {
    if (error.status === 401) return { reason: 'refused', text: 'Sign in as an administrator to change the access policy.' };
    if (error.status === 403) return { reason: 'refused', text: 'Only an administrator can change the access policy. This sign-in cannot.' };
    return { reason: 'unavailable', retry: true, text: 'The access policy could not be read just now, so it cannot be changed from here. Nothing was changed.' };
  }
  if (!data) return null;
  if (data.mode === 'off') return { reason: 'off', text: 'The station is in Off, so the policy is shown and cannot be changed. Switch to Warn on the Overview to edit it.' };
  if (data.mode === 'warn' && data.policySaved === false) return { reason: 'unsaved',
    text: 'Warn has not saved the policy yet. It does so within 15 seconds of being switched on, and nothing can be published until then.' };
  if (data.canChange !== true) return { reason: 'not_allowed', text: 'This sign-in can read the access policy and cannot change it.' };
  return null;
}

const FAILURES = {
  stale: 'The policy was changed somewhere else while this was open. It has been read again and nothing was published. Make the change again.',
  off: 'The station is in Off now, so the policy cannot be changed. Nothing was published.',
  signedOut: 'The sign-in has ended. Sign in again to change the policy. Nothing was published.',
  refused: 'The server refused this change, and nothing was saved. Among the things it refuses: a change to an administrator’s own access, a permission this sign-in may not hand on, a permission bound to one machine, and content limits or a whole-app selection it does not accept.',
  contracts: 'A contract file cannot be read, so publishing is paused: the permissions it declares would be dropped. Nothing was saved. The Access overview names the file.',
  unavailable: 'The server could not check or save this change just now. Nothing was changed.',
  unreachable: 'The server could not be reached. Nothing was changed.',
};
function failureOf(status, code) {
  const kind = status === 409 ? (code === 'read_only_in_off' ? 'off' : 'stale')
    : status === 401 ? 'signedOut' : status === 403 ? 'refused'
      : status === 503 && code === 'contracts_invalid' ? 'contracts'
        : status ? 'unavailable' : 'unreachable';
  return { kind, text: FAILURES[kind] };
}

/**
 * The household access policy as the editors read it, and one change at a time
 * through preview and publish. The policy is read once for the page.
 *
 * `onPublished()` is called when a change is published and again once the
 * server's read model has caught up, so the page around the editor can reload.
 */
export function usePolicyEditing({ enabled = true, onPublished = null } = {}) {
  const { data, loading, error, reload } = useAccessRead(enabled ? ACCESS_API : null, 'access policy');
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(null);
  const [published, setPublished] = useState(null);
  const stamp = data ? `${data.householdId}:${data.revision}` : null;
  const live = useRef(stamp);
  live.current = stamp;
  const turn = useRef(0);
  const later = useRef(null);
  const notify = useRef(onPublished);
  notify.current = onPublished;
  useEffect(() => () => { turn.current += 1; clearTimeout(later.current); }, []);

  async function send(route, body) {
    const mine = ++turn.current;
    const at = live.current;
    setBusy(true);
    setFailure(null);
    setPublished(null);
    try {
      const response = await daysideApiResponse(`${ACCESS_API}/${route}`, { method: 'POST', data: body });
      const result = await response.json().catch(() => null);
      if (mine !== turn.current) return null;
      // A preview of a policy that has since been read again describes nothing on screen. A publish is reported whatever else moved.
      if (route === 'preview' && at !== live.current) return null;
      if (response.ok) return result ?? {};
      const failed = failureOf(response.status, result?.code);
      setFailure(failed);
      setPreview(null);
      // A policy or a mode that moved on is read again, so the page shows what is true now.
      if (failed.kind === 'stale' || failed.kind === 'off') reload();
      return null;
    } catch {
      if (mine === turn.current) { setFailure(failureOf(0)); setPreview(null); }
      return null;
    } finally {
      if (mine === turn.current) setBusy(false);
    }
  }

  const current = preview && data && preview.revision === data.revision && preview.householdId === data.householdId ? preview : null;
  // After a publish the policy on screen is one revision behind until it has been read again. A change started from it would be refused as stale.
  const settling = Boolean(published && data && data.revision < published.revision);
  return {
    policy: data ?? null, loading: loading && !data, lock: lockOf({ data, error }), reload,
    preview: current, busy, failure, published,
    /** True when a control should not start another change. */
    held: busy || Boolean(current) || settling,
    /** Asks the server what a change would do. Nothing is saved. */
    async review(candidate, about = null) {
      if (!data || settling) return;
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
      reload();
      notify.current?.();
      clearTimeout(later.current);
      later.current = setTimeout(() => notify.current?.(), MODEL_KEPT_MS);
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
