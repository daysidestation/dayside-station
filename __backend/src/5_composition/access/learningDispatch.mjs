import { learningAssetBinding } from '../../../../__capabilities/learning/server/composition.mjs';
import { accessErrorStatus } from '#api/utils/accessErrorStatus.mjs';

export { learningAssetBinding };

export function permitsLearningAsset({ ctx, resource }) {
  return resource.type === 'learning-asset' && resource.householdId === ctx.householdId
    && (ctx.actor?.kind === 'anonymous' || ctx.actor?.kind === 'account' && ctx.membership?.active === true);
}

export async function authorizeLearningAsset({ runtime, primary, req, res, next, invoke, preview, rule }) {
  res.set('Cache-Control', 'private, no-store');
  const id = req.params.id;
  if (!primary || req.householdId !== primary || !/^[a-f0-9]{40}$/.test(id ?? '')) return res.sendStatus(404);
  try {
    const visibility = await rule.assetBinding(req);
    if (!['public', 'private'].includes(visibility)) return res.sendStatus(404);
    const identity = req.authIdentity;
    const currentAccount = () => {
      if (!identity?.session || identity.actor?.kind !== 'account' || identity.householdId !== primary || req.screen) return false;
      const member = runtime.directory.forAccount(primary, identity.actor.id);
      // The capability's draft grant uses person IDs, and its publisher check
      // uses the session's roles. Compare both to the live account binding.
      return member?.active && member.householdId === primary && member.personId === req.user?.sub
        && req.user?.hid === primary && member.accountId === identity.actor.id
        && Array.isArray(req.user.roles) && member.roles.every(role => req.user.roles.includes(role))
        && req.user.roles.every(role => member.roles.includes(role))
        && runtime.routes.isCurrent(identity)
        && !!runtime.sessionStore.resolve({ householdId: primary, accountId: identity.actor.id, sid: identity.session.id });
    };
    if (visibility === 'private' && !currentAccount()) return res.sendStatus(404);
    const ctx = visibility === 'public'
      ? { householdId: primary, actor: { kind: 'anonymous', id: 'learning-media' }, surface: 'browser', evidence: [] }
      : { ...identity, surface: 'browser' };
    const resource = { type: 'learning-asset', id, householdId: primary };
    const revalidate = async () => req.params.id === id && req.householdId === primary
      && (visibility === 'public' || currentAccount()) && await rule.assetBinding(req) === visibility;
    if (!await revalidate()) return res.sendStatus(404);
    if (preview) {
      const decision = await runtime.accessService.authorize(ctx, rule.action, resource);
      return decision.effect === 'allow' ? invoke() : res.sendStatus(404);
    }
    req.accessData = await runtime.accessService.resolveDataContext(ctx, rule.action, resource, rule.action + '.response', revalidate);
    delete req.headers['if-none-match'];
    delete req.headers['if-modified-since'];
    return invoke();
  } catch (error) {
    if (res.headersSent) return next(error);
    return res.sendStatus(accessErrorStatus(error) === 403 ? 404 : accessErrorStatus(error) ?? 503);
  }
}
