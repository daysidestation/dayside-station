import { proofUntil } from './proofTime.mjs';
import { hasEmbeddedAuthority } from '#system/http/embeddedAuthority.mjs';
import { accessErrorStatus } from '#api/utils/accessErrorStatus.mjs';
import { permitsPersonal } from './personalDispatch.mjs';

export const permitsIntake = permitsPersonal;

// Messages from Telegram to a bot. The bot's own secret proves where they come from.
const telegramActions = new Set(['nutrition.telegram.write', 'journalist.telegram.write', 'homebot.telegram.write']);

const boundActions = new Set([
  'nutrition.intake.write', 'nutrition.report.read', 'journalist.intake.write', 'journalist.quick.write',
  'feed.export', 'playback-settings.history', 'playback-settings.write',
]);

export function intakeBinding(method, path, policy, layer) {
  if (telegramActions.has(policy.id)) return method === 'POST' && hasEmbeddedAuthority(layer, path);
  return policy.scope === 'person' && boundActions.has(policy.id)
    && /^\/api\/v1\/(nutribot\/(voice|photo|text|upc|image|report(\.png)?)|journalist\/(memo|voice|text)|feed\/data\/export|playback-settings(\/choice|\/step)?)$/.test(path);
}

// A device name identifies a configured sender only after the server verifies
// its person-specific credential. The bot's binding and quota still apply.
export async function authorizeIntake({ runtime, primary, req, res, next, invoke, preview, rule }) {
  res.set('Cache-Control', 'private, no-store');
  if (!primary || req.householdId !== primary || req.screen) return res.sendStatus(403);
  const { action, policy } = rule;
  // The captured webhook middleware verifies the configured Telegram secret
  // before idempotency and sender resolution. The meal bot then checks its sponsored grant.
  if (telegramActions.has(action)) {
    if (req.authIdentity || !req.get('X-Telegram-Bot-Api-Secret-Token')) return res.sendStatus(403);
    return invoke();
  }
  const identity = req.authIdentity;
  const account = identity?.session && identity.actor?.kind === 'account';
  if (!policy.callerKinds.includes(account ? 'account' : 'device')) return res.sendStatus(401);
  if (account && identity.householdId !== primary) return res.sendStatus(403);
  const requested = req.query?.user;
  try {
    const member = account ? runtime.directory.forAccount(primary, identity.actor.id)
      : typeof requested === 'string' && requested ? runtime.directory.storageOwner(primary, requested) : null;
    if (!member?.active || !member.accountId || !member.personId || !member.storageKey) return res.sendStatus(403);
    const { storageKey, personId, accountId } = member;
    const resource = { type: 'person', id: personId, ownerId: personId, householdId: primary };
    for (const input of [req.query, req.body]) {
      if (!input) continue;
      if ([input.household, input.hid, input.homeId, input.householdId].some(x => x !== undefined && x !== primary)
        || [input.user, input.username, input.userId, input.member, input.chatId].some(x => x !== undefined && x !== storageKey)
        || [input.personId, input.ownerId].some(x => x !== undefined && x !== personId)) return res.sendStatus(403);
    }
    if (action === 'feed.export' && (req.personalAdmission !== 'feed.history'
        || req.personal?.storageKey !== storageKey)) return res.sendStatus(403);
    const verify = async () => {
      const device = await req.verifyWorkload?.(action, resource);
      return device?.kind === 'device' && device.householdId === primary && device.credentialId
        && req.get('X-Dayside-Device') === 'fleet:' + device.id
        && device.owner?.householdId === primary && device.owner.personId === personId
        && device.owner.accountId === accountId && device.grants?.some(g => g.scope === 'resource'
          && g.resource?.type === 'person' && g.resource.id === personId && g.action === action
          && g.effect === 'allow' && g.grantee?.kind === 'device' && g.grantee.id === device.id) ? device : null;
    };
    const device = account ? null : await verify();
    if (!account && !device) return res.sendStatus(403);
    const ctx = account ? { ...identity, surface: 'browser' } : {
      actor: { kind: 'device', id: device.id }, surface: 'service', householdId: primary,
      credentialGrants: device.grants, evidence: [{ kind: 'device', expiresAt: proofUntil(runtime.accessService) }],
    };
    const revalidate = async () => {
      const owner = runtime.directory.storageOwner(primary, storageKey);
      if (!owner?.active || owner.personId !== personId || owner.accountId !== accountId
          || owner.householdId !== primary || req.householdId !== primary) return false;
      if (account) return accountId === identity.actor.id && runtime.routes.isCurrent(identity)
        && !!runtime.sessionStore.resolve({ householdId: primary, accountId, sid: identity.session.id });
      const current = await verify();
      return current?.credentialId === device.credentialId && current.version === device.version
        && current.bindingRevision === device.bindingRevision && current.id === device.id;
    };
    if (!await revalidate()) return res.sendStatus(403);
    if (preview) {
      const decision = await runtime.accessService.authorize(ctx, action, resource);
      if (decision.effect !== 'allow') return res.sendStatus(decision.effect === 'unavailable' ? 503 : 403);
      return invoke();
    }
    const dispatch = () => {
      req.intakeSubject = Object.freeze({ storageKey, personId, deviceId: device?.id ?? null, revalidate });
      return invoke();
    };
    if (policy.kind === 'data') {
      req.accessData = await runtime.accessService.resolveDataContext(ctx, action, resource, action + '.response', revalidate);
      delete req.headers['if-none-match'];
      delete req.headers['if-modified-since'];
      return dispatch();
    }
    return await runtime.accessService.runAuthorized({ action, ctx, resource, revalidate }, dispatch);
  } catch (error) {
    if (res.headersSent) return next(error);
    return res.sendStatus(accessErrorStatus(error) ?? 503);
  }
}
