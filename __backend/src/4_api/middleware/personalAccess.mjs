import { admitScopedApplication, resolveRouteApp } from './permissionGate.mjs';
import { accessErrorStatus } from '../utils/accessErrorStatus.mjs';
import { personalHttpPolicy } from '../utils/personalHttpPolicy.mjs';

const domains = new Set(['health', 'nutrition', 'life', 'journalist', 'feed', 'triage']);

export function personalAccess({ scopedAuth, sessionCurrent, appRoutes }) {
  return async (req, res, next) => {
    if (!scopedAuth.routes.enabledFor(req)) return next();
    const prefix = req.path.split('/')[1].toLowerCase();
    const nutrition = /^\/health\/(nutrition|nutrilist|day|budget|goals)(?:\/|$)/i.test(req.path);
    const domain = nutrition ? 'nutrition' : prefix === 'health-dashboard' ? 'health' : prefix === 'lifelog' ? 'life' : prefix;
    if (!domains.has(domain)) return next();
    // Machine-only intakes have their own device and webhook authentication.
    if (/^\/journalist\/(webhook|voice|memo)\/?$/i.test(req.path)) return next();
    res.set('Cache-Control', 'private, no-store');
    // A credentialed fleet writer follows the verified workload path.
    // The intake guard validates its grant and linked owner at dispatch.
    if (scopedAuth.inheritedAdmission && req.method === 'POST' && /^\/journalist\/text\/?$/i.test(req.path)
        && /^Bearer dlsc1~/.test(req.get('Authorization') ?? '') && !req.authIdentity) return next();
    // Quick input verifies device enrollment and the allowed writer. A bearer
    // request always uses the session path, even if it also names a device.
    if (/^\/journalist\/text\/?$/i.test(req.path) && req.get('Authorization') === undefined) {
      if (req.method === 'OPTIONS') return next();
      if (req.method === 'POST' && req.get('X-Dayside-Device')) {
        const key = req.query.user;
        if (typeof key !== 'string' || !scopedAuth.directory.storageOwner(req.householdId, key)) return res.sendStatus(403);
        admitScopedApplication(req, resolveRouteApp(req.path, appRoutes));
        return next();
      }
    }
    const identity = req.authIdentity;
    if (!identity?.session || identity.actor?.kind !== 'account') return res.sendStatus(401);
    const householdId = req.householdId;
    if (identity.householdId !== householdId) return res.sendStatus(403);
    const actorId = identity.membership.personId;
    const personId = req.query.personId ?? actorId;
    const read = ['GET', 'HEAD'].includes(req.method);
    const delegated = personId !== actorId;
    const guardian = () => scopedAuth.directory.isGuardian(householdId, actorId, personId);
    try {
      if (delegated && (!read || !guardian())) return res.sendStatus(403);
      const scope = scopedAuth.resolveScope({ origin: householdId, actorId: personId });
      const member = scopedAuth.directory.member(scope.homeId, personId);
      if (!member?.active) return res.sendStatus(403);
      for (const data of [req.query, req.body]) {
        if (!data) continue;
        if ([data.hid, data.household, data.householdId, data.homeId].some(x => x !== undefined && x !== householdId)
          || [data.personId, data.userId, data.username, data.user, data.ownerId].some(x => x !== undefined
            && x !== personId && x !== member.storageKey)) return res.sendStatus(403);
      }
      const { id: action } = personalHttpPolicy(domain, req.method, req.path);
      // A named relationship satisfies only the subject check. The policy must
      // independently allow this domain's history for a non-self subject.
      const resource = { type: 'person', id: personId, householdId, ownerId: personId };
      const delegationFor = action => delegated ? {
        householdId, actor: identity.actor, personId, actions: [action],
        resource: { type: 'person', id: personId }, expiresAt: scopedAuth.routes.now() + 5000,
      } : null;
      const authorization = action => ({
        ctx: { ...identity, delegation: delegationFor(action), surface: 'browser' }, action, resource,
        revalidate: () => sessionCurrent(identity) && scopedAuth.routes.isCurrent(identity) && (!delegated || guardian()),
      });
      return await scopedAuth.accessService.runAuthorized(authorization(action), () => {
        if (action === 'health.history') {
          req.canReadNutrition = async () => {
            try {
              return await scopedAuth.accessService.runAuthorized(authorization('nutrition.history'), () => true);
            } catch (error) {
              if (error.accessDecision) return false;
              throw error;
            }
          };
        }
        req.personalAdmission = action;
        req.personal = scopedAuth.personData.personalStore(scope, action);
        // Express may otherwise convert a response into 304 using another login's validator.
        delete req.headers['if-none-match'];
        delete req.headers['if-modified-since'];
        admitScopedApplication(req, resolveRouteApp(req.path, appRoutes));
        return next();
      });
    } catch (error) {
      const status = accessErrorStatus(error) ?? accessErrorStatus({ code: error.accessDecision?.reason });
      if (!status || res.headersSent) return next(error);
      return res.sendStatus(status);
    }
  };
}
