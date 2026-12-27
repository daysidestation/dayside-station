import { useEffect, useRef, useState } from 'react';
import { daysideApiResponse } from '../../../lib/api.mjs';
import { ACCESS_API } from './accessLinks.js';
import { useAccessShell } from './accessShell.js';
import { useAccessRead } from './useAccessModel.js';
import { LOG_NAME, REVIEW } from './words.js';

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

/** Whether this sign-in may still read the policy, asked without touching what is on screen: 401, 403, or null when it may or nobody can say. */
async function refusedNow() {
  try { const { status } = await daysideApiResponse(ACCESS_API); return status === 401 || status === 403 ? status : null; } catch { return null; }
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
 * When a change is published the frame is told, once: it reads its summary
 * again, and each part of the page what it had read (useAccessModel.js).
 */
export function usePolicyEditing({ enabled = true } = {}) {
  const { data, loading, error, reload } = useAccessRead(enabled ? ACCESS_API : null, LOG_NAME.policy);
  const { saved, left } = useAccessShell();
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(null);
  const [published, setPublished] = useState(null);
  const [refused, setRefused] = useState(null);
  const stamp = data ? `${data.householdId}:${data.revision}` : null;
  const live = useRef(stamp);
  live.current = stamp;
  const turn = useRef(0);
  useEffect(() => () => { turn.current += 1; }, []);

  /**
   * Locks the editor when a refused change means that this sign-in may change nothing any more. The server
   * answers 403 for one change it does not allow too, so the policy's own read tells the two apart.
   */
  async function lockIfRefused(failed) {
    if (failed?.kind === 'signedOut') setRefused(401);
    else if (failed?.kind === 'refused') setRefused(await refusedNow());
  }

  async function send(route, body) {
    const mine = ++turn.current;
    const at = live.current;
    setBusy(true);
    setFailure(null);
    setPublished(null);
    const { result, failure: failed } = await askPolicy(route, body);
    // Saved is saved, though this page was left meanwhile: the frame is still there.
    if (route === 'activate' && result) saved();
    if (mine !== turn.current) return null;
    if (failed) await lockIfRefused(failed);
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
  const lock = lockOf({ data, error }) ?? (left ? { reason: 'signedOut', text: REVIEW.lock.left }
    // `kept`: what was typed stays on screen, and Retry opens it again once this sign-in may change it.
    : refused ? { reason: refused === 401 ? 'signedOut' : 'refused', kept: true, retry: true, text: refused === 401 ? REVIEW.lock.ended : REVIEW.lock.noLonger } : null);
  /** Reads the policy again. While refused it asks first, so a second refusal does not take what was typed off the screen. */
  async function again() {
    if (refused) {
      const status = await refusedNow();
      setRefused(status);
      if (status) return;
      setFailure(null);
    }
    reload();
  }
  return {
    policy: data ?? null, loading: loading && !data, lock, reload: again, lockIfRefused,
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
