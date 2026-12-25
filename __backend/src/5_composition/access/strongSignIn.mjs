import { DEVICE_UNLOCK, requireRecentProof, needsRecentProof } from '../../../../__capabilities/iam/server/public.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';

export function createStrongSignInCheck({ policyFor, sessionStore, accountFactors, deviceUnlocks = async () => false }) {
  return async (ctx, action) => {
    if (ctx.actor.kind !== 'account') return null;
    const installation = action.scope === 'system' && action.id.startsWith('installation.');
    const surface = installation || action.authority || action.id.startsWith('admin.') || needsRecentProof(action.id)
      ? 'admin' : action.id.startsWith('finance.') ? 'finance' : null;
    if (!surface) return null;
    const policy = surface === 'admin' ? { admin: true } : policyFor(ctx.householdId, surface);
    if (policy == null || policy[surface] === false) return null;
    if (typeof policy !== 'object' || Array.isArray(policy)
        || (Object.hasOwn(policy, surface) && policy[surface] !== true)) {
      throw new InfrastructureError('Invalid strong sign-in policy', { code: 'store_unreadable' });
    }
    if (policy[surface] !== true) return null;
    if (installation ? !ctx.installationRoles?.includes('installation-owner') : ctx.membership?.ageClass !== 'adult') return 'forbidden';
    const accountId = ctx.actor.id;
    const sid = ctx.evidence.find(item => item.kind === 'session' && item.expiresAt > ctx.now)?.ref;
    if (!sid) return 'unauthenticated';
    const session = sessionStore.resolve({ householdId: ctx.householdId, accountId, sid });
    if (!session) return 'unauthenticated';
    // Unlocked on the owner's phone: good while the unlock is recent and the phone is still trusted.
    if (session.authMethod === DEVICE_UNLOCK) {
      return requireRecentProof(session, action.id, ctx.now) === 'allow' && await deviceUnlocks(session)
        ? null : 'strong_sign_in_required';
    }
    if (!accountFactors) throw new InfrastructureError('Account factors unavailable', { code: 'store_unreadable' });
    const revision = await accountFactors.currentRevision(accountId);
    return Number.isSafeInteger(revision) && revision > 0 && revision === session.factorRevision
      && requireRecentProof(session, action.id, ctx.now) === 'allow' ? null : 'strong_sign_in_required';
  };
}
