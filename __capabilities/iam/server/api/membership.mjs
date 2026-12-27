/**
 * Who is the owner, an administrator or a member, for Admin; and the owner's
 * changes to it, each previewed and then activated.
 *
 *   GET  <path>                                  -> { ownerId, you, canChange, people: [{ id, membership, adult, signIn, unfit }] }
 *   POST <path>/preview  { change }              -> { digest, summary, needsConfirm }
 *        change: { kind: 'role', personId, role: 'admin' | 'member' } | { kind: 'handover', personId }
 *   POST <path>/activate { digest, confirm? }    -> { done: true, summary }
 *        a handover needs `confirm`: the successor's id, given a second time
 *
 *   403 owner_only            an administrator who is not the owner, for preview and activate
 *   409 owner_needs_handover  the owner's own role; not_adult, no_sign_in, no_profile; no_change; stale
 *   400 invalid_change, confirm_required      404 no_such_member
 *   503 membership_unavailable, history_unavailable (review and retry), membership_history_incomplete, handover_unconfirmed
 *   200 summary.warning means ownership changed but cleanup is incomplete. Do not repeat the handover.
 *
 * Mount it on the Admin router, behind that router's own guard. `before(req)`
 * is the mounting side's check of every request and may answer `{ status, body }`.
 * `actorOf(req)` names the signed-in person from the verified session.
 * `api` is `{ read, preview, activate }` (HouseholdMembership.mjs).
 */
export function mountMembership(router, api, { path = '/access/membership', before = null, actorOf, failed = null } = {}) {
  const guarded = handler => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const refusal = await before?.(req);
      if (refusal) return res.status(refusal.status).json(refusal.body);
      const actor = actorOf(req);
      if (typeof actor !== 'string' || !actor) return res.status(401).json({ code: 'login_required' });
      const result = handler(actor, req.body ?? {});
      const { status = 200, ...body } = result;
      return res.status(status).json(body);
    } catch (error) {
      failed?.(error);
      if (res.headersSent) return undefined;
      return res.status(503).json({ code: 'membership_unavailable' });
    }
  };
  router.get(path, guarded(actor => api.read(actor)));
  router.post(`${path}/preview`, guarded((actor, body) => api.preview(actor, body.change)));
  router.post(`${path}/activate`, guarded((actor, body) => api.activate(actor, body.digest, body.confirm ?? null)));
  return router;
}
