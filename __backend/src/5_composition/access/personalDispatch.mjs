import { schoolBinding } from './schoolDispatch.mjs';
import { accessErrorStatus } from '#api/utils/accessErrorStatus.mjs';

// Only these handlers take the storage owner directly from the audited
// request field. Keep object-only lookups and implicit/default users unresolved.
const school = [
  /^users\/:userId\/(results|material-progress)$/,
  /^(language|sentence-ladder)\/users\/:userId\/(day|log|screen|pacing|day-size|roll|history|recording|transcribe)$/,
  /^(language|sentence-ladder)\/recordings\/:userId\/:corpusId\/:seq$/,
  /^language-reels\/users\/:userId\/reels\/:reelId(\/stages\/:stage|\/attempts)?$/,
  /^rubiks-cube\/users\/:userId\/courses\/:courseId(\/(open|restart|turn|demo|hint|answer|physical\/(import|coach|coach\/advance|verify)|packets(\/:packetId(\/verify)?)?))?$/,
];
const piano = [
  /^game-budget\/(session(\/:sessionId\/(settle|close))?|credits)$/,
  /^school-piano-challenges\/:descriptorId\/completion$/,
  /^(attempts|game-budget|board-game-day|challenges\/prepare|piano-challenge-profile|lesson-sittings|lesson-legit|learning|program-assignments|preferences|preset)$/,
  /^(studio|compositions)(\/:id)?$/,
  /^practice\/:scoreKey(\/coach)?$/,
  /^progress(\/:collection\/:drillId)?$/,
  /^(enrollments\/:programId|pending-checkpoints\/:contentId|history\/:date\/:takeId)$/,
];

const producerAuthor = req => req.body?.author;
const locationOwner = req => req.user?.sub === req.params.user && req.params.user;
const pathUser = req => req.params?.userId;
const learner = req => req.params?.learnerId;
const selectionUser = req => req.body?.userId;
const sessionUser = req => req.user?.sub;
const learningOwner = req => {
  const member = req.authIdentity?.membership;
  return member?.personId === req.user?.sub && req.user?.hid === req.householdId && member?.storageKey;
};
const saveUser = req => {
  const sub = sessionUser(req);
  // EmulatorAccessPolicy normalizes the username before saving.
  return typeof sub === 'string' && sub.trim().toLowerCase() === sub ? sub : null;
};

// The resolver is retained on the terminal rule. Different resolvers on
// aliases of the same handler must fail the mount conflict check.
export function personalBinding(path, policy) {
  if (policy.scope !== 'person' || !policy.callerKinds.includes('account')) return false;
  const prefix = '/api/v1/' + policy.owner;
  if (path !== prefix && !path.startsWith(prefix + '/')) return false;
  const route = path.slice(prefix.length + 1);
  switch (policy.owner) {
    case 'school':
      return school.some(pattern => pattern.test(route)) ? pathUser : schoolBinding(route, policy);
    case 'learning':
      return /^preparation(?:\/:id(?:\/(?:submit|search|voice|image))?)?$/.test(route) && learningOwner;
    case 'scan':
      return route === 'phone' && sessionUser;
    case 'location':
      return route === ':user/timeline' && locationOwner;
    case 'piano':
      if (route === 'activity/desk/:userId') return pathUser;
      if (policy.id === 'piano.author.write') return producerAuthor;
      return route.startsWith('users/:userId/') && piano.some(pattern => pattern.test(route.slice('users/:userId/'.length))) && pathUser;
    case 'piano-games':
      return /^(chess|:gameId)\/users\/:userId\/resumable$/.test(route) && pathUser;
    case 'economy':
      // Administrative adjustments, earning and market transfers need an
      // independent issuer decision even when the target is the caller.
      return /^users\/:userId\/(wallet|bank|sessions(\/:sessionId\/(settle|close))?|passes(\/:passId\/(consume|refund))?)$/.test(route) && pathUser;
    case 'earnings':
      return route === 'preview/:learnerId' && learner;
    case 'arcade-game-sessions':
      return route === 'grants/:userId' && pathUser;
    case 'gratitude':
      return policy.kind === 'command' && route === 'selections/:category' && selectionUser;
    case 'notes':
      // The router also checks the connected account's owner before dispatch.
      return ['', 'notebooks', 'page', 'tidy', 'pictures', 'pictures/title', 'pictures/:id', ':id'].includes(route) && sessionUser;
    case 'media':
      return /^(my-display-tabs(\/undo)?|my-displays(\/:id(\/settings)?)?)$/.test(route) && sessionUser;
    case 'emulator':
      if (['library', 'games/:system/:gameId/players'].includes(route)) return saveUser;
      return /^(save\/:system\/:gameId|state\/:system\/:gameId\/:slot|checkpoint\/:system\/:gameId(\/(recovery(\/revision\/:revision)?|history|revision\/:revision|reset|import|recover|repair))?)$/.test(route) && saveUser;
    default:
      return false;
  }
}

export function permitsPersonal({ ctx, resource }) {
  return ctx.actor?.kind === 'account' && ctx.membership?.active === true
    && ctx.membership.accountId === ctx.actor.id && ctx.membership.householdId === ctx.householdId
    && resource.type === 'person' && resource.householdId === ctx.householdId
    && resource.id === resource.ownerId && resource.ownerId === ctx.membership.personId;
}

export async function authorizePersonal({ runtime, primary, req, res, next, invoke, preview, rule }) {
  const identity = req.authIdentity;
  res.set('Cache-Control', 'private, no-store');
  if (!identity?.session || identity.actor?.kind !== 'account') return res.sendStatus(401);
  const { householdId, actor } = identity;
  const key = rule.personalBinding(req, preview);
  // These legacy stores still operate in the installation household.
  if (!primary || householdId !== primary || req.householdId !== primary
      || typeof key !== 'string' || !key || key === 'guest') return res.sendStatus(403);
  try {
    const { action, policy } = rule;
    const member = runtime.directory.forAccount(primary, actor.id);
    if (!member?.active || !member.personId || member.storageKey !== key) return res.sendStatus(403);
    const personId = member.personId;
    if (rule.personalBinding === learningOwner && personId !== req.user?.sub) return res.sendStatus(403);
    if ((rule.personalBinding === sessionUser || rule.personalBinding === saveUser || rule.personalBinding === locationOwner)
        && personId !== key) return res.sendStatus(403);
    const revalidate = () => {
      const current = runtime.directory.storageOwner(primary, key);
      return current?.active && current.personId === personId && current.accountId === actor.id
        && current.householdId === primary && current.storageKey === key && rule.personalBinding(req, preview) === key
        && (rule.personalBinding !== learningOwner || current.personId === req.user?.sub)
        && runtime.routes.isCurrent(identity)
        && !!runtime.sessionStore.resolve({ householdId, accountId: actor.id, sid: identity.session.id });
    };
    if (!revalidate()) return res.sendStatus(403);
    for (const data of [req.query, req.body]) {
      if (!data) continue;
      if ([data.householdId, data.homeId, data.hid, data.household].some(x => x !== undefined && x !== primary)
        || [data.personId, data.ownerId].some(x => x !== undefined && x !== personId)
        || [data.user, data.userId, data.username, data.learnerId].some(x => x !== undefined && x !== key)) {
        return res.sendStatus(403);
      }
    }
    const ctx = { ...identity, surface: 'browser' };
    const resource = { type: 'person', id: personId, ownerId: personId, householdId };
    if (preview) {
      const decision = await runtime.accessService.authorize(ctx, action, resource);
      if (decision.effect !== 'allow') return res.sendStatus(decision.effect === 'unavailable' ? 503 : 403);
      return invoke();
    }
    if (policy.kind === 'data') {
      req.accessData = await runtime.accessService.resolveDataContext(ctx, action, resource, action + '.response', revalidate);
      delete req.headers['if-none-match'];
      delete req.headers['if-modified-since'];
      return invoke();
    }
    return await runtime.accessService.runAuthorized({ ctx, action, resource, revalidate }, invoke);
  } catch (error) {
    if (res.headersSent) return next(error);
    return res.sendStatus(accessErrorStatus(error) ?? 503);
  }
}
