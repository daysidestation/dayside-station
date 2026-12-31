// A signature needs a named account even when a household permits anonymous
// reads. A paired screen cannot sign for the person selected on the screen.
export function requireSignedMember(req, res, next) {
  res.set('Cache-Control', 'private, no-store');
  const { actor, membership, session, householdId } = req.authIdentity ?? {};
  if (!session?.id || actor?.kind !== 'account' || !actor.id) return res.sendStatus(401);
  if (!householdId || householdId !== req.householdId || membership?.householdId !== householdId
      || !membership.active || membership.accountId !== actor.id || !membership.storageKey
      || req.screen?.shared || req.screenAccess || ['cross-site', 'same-site'].includes(req.get('Sec-Fetch-Site'))) {
    return res.sendStatus(403);
  }
  next();
}
