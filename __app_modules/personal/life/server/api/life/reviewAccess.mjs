/**
 * The access rule for review routes.
 *
 *   1. Signed in: req.user.sub, which only a verified session token sets.
 *   2. Revocable: req.user.sid. The token resolver has already checked that
 *      the session is live, so a signed-out device has no req.user at all.
 *   3. The owner comes from the session: the scoped storage key when there is
 *      one, otherwise the account name. Nothing from the query, the body or
 *      the path names a person, and req.lifeUsername is not read.
 *   4. In a scoped session the actor must be the person acted for. A guardian
 *      reading for a child gets the same 404 as a review that does not exist.
 *
 * `isReviewOwner(ownerKey)` answers whether that key is one safe path segment
 * with a profile behind it. Every refusal here is independent of whether any
 * review exists.
 */
export function createReviewAccess({ isReviewOwner }) {
  return function reviewAccess(req, res, next) {
    res.set('Cache-Control', 'private, no-store');
    const user = req.user;
    if (!user?.sub || !user.sid) return res.status(401).json({ error: 'login_required' });
    if (req.personal && req.authIdentity?.membership?.personId !== req.personal.personId) {
      return res.status(404).json({ error: 'not_found' });
    }
    const ownerKey = req.personal?.storageKey ?? user.sub;
    if (!isReviewOwner(ownerKey)) return res.status(404).json({ error: 'not_found' });
    req.reviewOwner = { ownerKey, sub: user.sub };
    next();
  };
}
