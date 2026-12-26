import { useEffect, useRef, useState } from 'react';
import { daysideApiResponse } from '../../../lib/api.mjs';
import { ACCESS_API } from './accessLinks.js';
import { useAccessRead } from './useAccessModel.js';
import { MODEL_KEPT_MS } from './usePolicyEditing.js';

export const MEMBERSHIP_API = `${ACCESS_API}/membership`;

const REFUSED = {
  owner_only: 'Only the owner can change this, and this sign-in is not the owner’s. Nothing was changed.',
  owner_needs_handover: 'The owner stays the owner until the ownership is handed to somebody else. Nothing was changed.',
  not_adult: 'A child’s account cannot be an administrator or the owner. Nothing was changed.',
  no_sign_in: 'This person has no password yet, so they cannot be an administrator or the owner. Nothing was changed.',
  no_profile: 'This person has no profile, so their place cannot be changed. Nothing was changed.',
  no_change: 'This person already has that place. Nothing was changed.',
  no_such_member: 'This person is no longer in the household. Nothing was changed.',
  stale: 'The household’s people changed while this was open, or the review is more than five minutes old. It has been read again and nothing was changed. Make the change again.',
  history_unavailable: 'The change could not be written to the history, so it was not made.',
  login_required: 'The sign-in has ended. Sign in again as the owner. Nothing was changed.',
};
function failureOf(status, code) {
  if (REFUSED[code]) return REFUSED[code];
  if (status === 401) return REFUSED.login_required;
  if (status === 403) return REFUSED.owner_only;
  return status ? 'The server could not check or save this change just now. Open the History to see whether anything was recorded.'
    : 'The server could not be reached. Open the History to see whether anything was recorded.';
}

/**
 * Who is the owner, an administrator or a member, and one change to it at a
 * time: review (the server says what it would do), then publish. A handover
 * has a second confirmation between the two.
 *
 * `available` is false where the server has no such route (scoped sign-in),
 * and the page then shows the place without a control.
 */
export function useMembership({ enabled = true, onChanged = null } = {}) {
  const { data, loading, error, reload } = useAccessRead(enabled ? MEMBERSHIP_API : null, 'household places');
  const [preview, setPreview] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(null);
  const [done, setDone] = useState(null);
  const turn = useRef(0);
  const notify = useRef(onChanged);
  notify.current = onChanged;
  const later = useRef(null);
  useEffect(() => () => { turn.current += 1; clearTimeout(later.current); }, []);

  async function send(route, body) {
    const mine = ++turn.current;
    setBusy(true);
    setFailure(null);
    setDone(null);
    try {
      const response = await daysideApiResponse(`${MEMBERSHIP_API}/${route}`, { method: 'POST', data: body });
      const result = await response.json().catch(() => null);
      if (mine !== turn.current) return null;
      if (response.ok) return result ?? {};
      setFailure(failureOf(response.status, result?.code));
      setPreview(null);
      setConfirming(false);
      if (response.status === 409) reload();
      return null;
    } catch {
      if (mine === turn.current) { setFailure(failureOf(0)); setPreview(null); setConfirming(false); }
      return null;
    } finally {
      if (mine === turn.current) setBusy(false);
    }
  }

  return {
    membership: data ?? null, loading: loading && !data, available: Boolean(data), error: data ? null : error,
    preview, confirming, busy, failure, done,
    held: busy || Boolean(preview),
    /** Asks the server what a change would do. Nothing is saved. */
    async review(change) {
      setPreview(null);
      setConfirming(false);
      const result = await send('preview', { change });
      if (result) setPreview({ ...result, change });
    },
    /** A handover's first step: on to the second confirmation. */
    proceed() { if (preview?.needsConfirm) setConfirming(true); },
    back() { setConfirming(false); },
    /** Publishes the change on screen. A handover only from its second confirmation. */
    async publish() {
      if (!preview || (preview.needsConfirm && !confirming)) return;
      const result = await send('activate', { digest: preview.digest, ...(preview.needsConfirm ? { confirm: preview.change.personId } : {}) });
      if (!result) return;
      setPreview(null);
      setConfirming(false);
      setDone(result.summary);
      // After a handover this sign-in has ended: there is nothing left to read with it.
      if (result.summary?.kind === 'handover') return;
      reload();
      notify.current?.();
      // The server keeps its member list a few seconds: the roles beside the place are read once more when it has caught up.
      clearTimeout(later.current);
      later.current = setTimeout(() => notify.current?.(), MODEL_KEPT_MS);
    },
    cancel() {
      turn.current += 1;
      setBusy(false);
      setPreview(null);
      setConfirming(false);
      setFailure(null);
    },
    dismiss() { setFailure(null); setDone(null); },
  };
}
