/**
 * Whether the caller of a request may use a permission: for a page that shows a control only to
 * those it will work for. It decides nothing: the operation behind the control is checked by itself.
 * @param {Object} deps
 * @param {{accessService: {authorize: Function}}|null} deps.runtime - the scoped access runtime
 * @param {boolean} deps.enforced - while permissions are not enforced, no operation is refused
 * @param {{action: string, owner?: string}} permission - `owner`: the router that serves it; without one it is for the
 *   caller's own data
 * @returns {(req: Object) => Promise<boolean>}
 */
export function mayUse({ runtime, enforced }, { action, owner }) {
  if (!enforced) return async () => true;
  return async (req) => {
    if (!runtime || !req.authIdentity || req.authIdentity.householdId !== req.householdId) return false;
    try {
      const { householdId } = req;
      const person = req.authIdentity.membership?.personId;
      const decision = await runtime.accessService.authorize({ ...req.authIdentity, surface: 'browser' }, action,
        owner ? { type: 'router', id: owner, householdId } : { type: 'person', id: person, ownerId: person, householdId });
      return decision.effect === 'allow';
    } catch {
      return false;
    }
  };
}

export default mayUse;
