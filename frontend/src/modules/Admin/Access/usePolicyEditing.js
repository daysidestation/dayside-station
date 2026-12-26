import { useEffect, useRef, useState } from 'react';
import { daysideApiResponse } from '../../../lib/api.mjs';
import { ACCESS_API } from './accessLinks.js';
import { useAccessShell } from './accessShell.js';
import { useAccessRead } from './useAccessModel.js';
import { LOG_NAME, REVIEW } from './words.js';

/** How long the server keeps the read model: a published change shows in it after this. */
export const MODEL_KEPT_MS = 5500;

/**
 * Why the policy cannot be changed from here, or null when it can.
 * `{ reason, text, retry? }`. The server refuses the same things; this says so before anybody tries.
 */
export function lockOf({ data, error }) {
  if (error) {
    if (error.status === 401) return { reason: 'refused', text: REVIEW.lock.signIn };
    if (error.status === 403) return { reason: 'refused', text: REVIEW.lock.notAdmin };
    return { reason: 'unavailable', retry: true, text: REVIEW.lock.unread };
  }
  if (!data) return null;
  if (data.mode === 'off') return { reason: 'off', text: REVIEW.lock.off };
  if (data.mode === 'warn' && data.policySaved === false) return { reason: 'unsaved', text: REVIEW.lock.unsaved };
  if (data.canChange !== true) return { reason: 'not_allowed', text: REVIEW.lock.readOnly };
  return null;
}

function failureOf(status, code) {
  const kind = status === 409 ? (code === 'read_only_in_off' ? 'off' : 'stale')
    : status === 401 ? 'signedOut' : status === 403 ? 'refused'
      : status === 503 && code === 'contracts_invalid' ? 'contracts'
        : status ? 'unavailable' : 'unreachable';
  return { kind, text: REVIEW.failed[kind] };
}

/** A new assignment's id. The server keeps it, and Remove names it. */
export const newAssignmentId = () => 'assignment.' + (globalThis.crypto?.randomUUID?.() ?? (Date.now() + '.' + Math.random().toString(36).slice(2)));

/** One question to `preview` or `activate`: `{ result }`, or `{ failure }` in the words of the review. */
export async function askPolicy(route, body) {
  try {
    const response = await daysideApiResponse(`${ACCESS_API}/${route}`, { method: 'POST', data: body });
    const result = await response.json().catch(() => null);
    return response.ok ? { result: result ?? {} } : { failure: failureOf(response.status, result?.code) };
  } catch {
    return { failure: failureOf(0) };
  }
}

/**
 * The household access policy as the editors read it, and one change at a time
 * through preview and publish. The policy is read once for the page.
 *
 * `onPublished()` is called when a change is published and again once the
 * server's read model has caught up, so the page around the editor can reload.
 */
export function usePolicyEditing({ enabled = true, onPublished = null } = {}) {
  const { data, loading, error, reload } = useAccessRead(enabled ? ACCESS_API : null, LOG_NAME.policy);
  const { reloadModel } = useAccessShell();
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
    const { result, failure: failed } = await askPolicy(route, body);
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
      // The frame reads its summary again, and with it the list beside the page.
      reloadModel();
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
