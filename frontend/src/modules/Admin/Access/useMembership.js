import { useEffect, useRef, useState } from 'react';
import { daysideApiResponse } from '../../../lib/api.mjs';
import { ACCESS_API } from './accessLinks.js';
import { useAccessShell } from './accessShell.js';
import { useAccessRead } from './useAccessModel.js';
import { LOG_NAME, PLACE_EDIT } from './words.js';

export const MEMBERSHIP_API = `${ACCESS_API}/membership`;

const REFUSED = PLACE_EDIT.refused;
function failureOf(status, code) {
  if (REFUSED[code]) return REFUSED[code];
  if (status === 401) return REFUSED.login_required;
  if (status === 403) return REFUSED.owner_only;
  return status ? PLACE_EDIT.notSaved : PLACE_EDIT.unreachable;
}

/** The list with a saved change in it, until the list itself has been read again. */
function withChange(membership, { kind, personId, to, outgoing }) {
  if (!membership) return null;
  const places = kind === 'handover' ? { [personId]: 'owner', [outgoing]: 'admin' } : { [personId]: to };
  return { ...membership, people: membership.people.map(row => (places[row.id] ? { ...row, membership: places[row.id] } : row)) };
}

/**
 * Who is the owner, an administrator or a member, and one change to it at a
 * time: review (the server says what it would do), then publish. A handover
 * has a second confirmation between the two.
 *
 * `available` is false where the server has no such route (scoped sign-in),
 * and the page then shows the place without a control.
 */
export function useMembership({ enabled = true } = {}) {
  const { data, loading, error, reload } = useAccessRead(enabled ? MEMBERSHIP_API : null, LOG_NAME.places);
  const { saved, leave } = useAccessShell();
  const [preview, setPreview] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(null);
  const [done, setDone] = useState(null);
  // The last change, and the list it was made on.
  const [made, setMade] = useState(null);
  const turn = useRef(0);
  useEffect(() => () => { turn.current += 1; }, []);

  async function send(route, body) {
    const mine = ++turn.current;
    setBusy(true);
    setFailure(null);
    setDone(null);
    try {
      const response = await daysideApiResponse(`${MEMBERSHIP_API}/${route}`, { method: 'POST', data: body });
      const result = await response.json().catch(() => null);
      // Saved is saved, though this page was left meanwhile. After a handover this sign-in has ended, and nothing is read with it.
      if (route === 'activate' && response.ok) { if (result?.summary?.kind === 'handover') leave(); else saved(); }
      if (mine !== turn.current) return null;
      if (response.ok) return result ?? {};
      setFailure(failureOf(response.status, result?.code));
      setPreview(null);
      setConfirming(false);
      // The list says what is true now, and whether this sign-in may still read it.
      if ([401, 403, 409].includes(response.status)) reload();
      return null;
    } catch {
      if (mine === turn.current) { setFailure(failureOf(0)); setPreview(null); setConfirming(false); }
      return null;
    } finally {
      if (mine === turn.current) setBusy(false);
    }
  }

  return {
    membership: made && made.on === data ? withChange(data, made.summary) : data ?? null, loading: loading && !data, available: Boolean(data), error: data ? null : error,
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
      setMade({ on: data, summary: result.summary });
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
