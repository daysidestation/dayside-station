import { arrivesFromHome } from '#system/http/homeArrival.mjs';
import { createAuthFactorsRouter } from './authFactors.mjs';
import { createFactorSessionRouter } from './authFactorSessions.mjs';
import { Router } from 'express';
import { signToken } from '#system/auth/jwt.mjs';
import { SESSION_COOKIE, cookieValue } from '../../middleware/tokenResolver.mjs';
import { ownedAnswer, presentedDevice, refuseDevice, wantsToken } from './deviceSession.mjs';
import { accessErrorStatus } from '../../utils/accessErrorStatus.mjs';

const fourHundredDays = 400 * 86_400;

function cookie(req, token, maxAge) {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${req.secure ? '; Secure' : ''}`;
}

function verified(req) {
  return req.authIdentity?.actor?.kind === 'account' ? req.authIdentity : null;
}

// Resolve the question without accessing a session store or issuing an invite.
// The warning reader asks it after the legacy handler has finished.
function sessionsAccess(identity, scope) {
  const household = scope === 'household';
  if (scope !== undefined && !household) return null;
  const { householdId, actor, membership } = identity;
  const selector = { householdId, ...(household ? {} : { accountId: actor.id }) };
  const action = household ? 'access.sessions.manage' : 'access.sessions.self';
  const resource = { type: 'sessions', id: householdId, householdId, ownerId: household ? null : membership.personId };
  return { selector, authorization: { action, resource, ctx: { ...identity, surface: 'browser' } } };
}

function inviteAccess(identity) {
  const { householdId } = identity;
  return { authorization: {
    action: 'access.invite.manage', ctx: { ...identity, surface: 'browser' },
    resource: { type: 'enrollment', id: householdId, householdId },
  } };
}

export function scopedAccountAccess(operation) {
  switch (operation) {
    case 'GET /api/v1/auth/sessions':
    case 'HEAD /api/v1/auth/sessions':
    case 'DELETE /api/v1/auth/sessions/:id': return sessionsAccess;
    case 'POST /api/v1/auth/invite': return inviteAccess;
    default: return null;
  }
}

const unavailable = res => res.status(503).json({ code: 'policy_adapter_unavailable' });
const unauthorized = res => res.status(401).json({ code: 'unauthenticated' });
const validLogin = (username, password) => typeof username === 'string' && username.length > 0 && username.length <= 128
  && typeof password === 'string' && password.length > 0 && password.length <= 1024;

export function createScopedSessionRouter({ authService, sessionStore, scopedAuth, deviceOwner = null, deviceOwned = null, fromHome = arrivesFromHome, deviceLost = null, deviceProofs = null, logger, demo = false }) {
  const router = Router();
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  if (scopedAuth.boundFor) router.use((req, res, next) => {
    if (!scopedAuth.boundFor(req)) return res.status(404).json({ code: 'unknown_household' });
    return next();
  });

  for (const name of ['request', 'approve', 'count']) {
    router.post('/support/' + name, async (req, res) => {
      const identity = verified(req);
      if (!identity) return unauthorized(res);
      if (!scopedAuth.support) return unavailable(res);
      const result = await scopedAuth.support[name](identity, req.body ?? {});
      return result.ok ? res.json(result) : res.status(403).json({ code: 'forbidden' });
    });
  }

  function issueFor(req, res, user, session, bearer = false) {
    const config = scopedAuth.signingConfig();
    if (!config?.secret) return unavailable(res);
    const now = scopedAuth.now();
    const expiresIn = Math.floor((session.expiresAt - now) / 1000);
    if (expiresIn < 1) return unauthorized(res);
    const token = signToken({
      sub: user.personId, hid: user.householdId, aid: user.accountId, sid: session.id,
      iat: Math.floor(now / 1000), exp: Math.floor(session.expiresAt / 1000),
    }, config.secret, { issuer: config.issuer, algorithm: config.algorithm });
    if (bearer) return token;
    res.set('X-Dayside-Session-Id', session.id);
    res.set('Set-Cookie', cookie(req, token, Math.min(fourHundredDays, expiresIn)));
    return token;
  }

  function newSession(req, res, user, bearer) {
    if (!scopedAuth.signingConfig()?.secret) return unavailable(res);
    const session = sessionStore.create({ ...user, userAgent: req.get('user-agent'), ip: req.ip });
    if (!session) return unauthorized(res);
    const token = issueFor(req, res, user, session, bearer);
    if (res.headersSent) return;
    logger?.info?.('auth.session.issued', { householdId: user.householdId, accountId: user.accountId, bearer });
    if (bearer) return res.json({ token });
    return res.sendStatus(204);
  }

  if (scopedAuth.accountFactors) {
    router.use('/factors', createAuthFactorsRouter({ accountFactors: scopedAuth.accountFactors }));
    router.use('/factors/session', createFactorSessionRouter({
      accountFactors: scopedAuth.accountFactors, authService, newSession, clock: scopedAuth.now,
    }));
  }

  const login = bearer => async (req, res) => {
    const { username, password } = req.body ?? {};
    if (!validLogin(username, password)) return res.status(400).json({ code: 'invalid_credentials' });
    if (!req.householdId) return res.status(404).json({ code: 'unknown_household' });
    const user = await authService.login({ householdId: req.householdId, loginName: username, password });
    if (!user) return unauthorized(res);
    return newSession(req, res, user, bearer);
  };
  router.post('/session', login(false));
  router.post('/token', login(true));

  // A device somebody owns signs its own pages in as that person. The session is marked
  // `device`, and carries no proof of a second factor: Admin and Finance still ask for one.
  router.post('/device-session', async (req, res) => {
    const device = presentedDevice(req);
    const held = device && await deviceOwner?.(device);
    const user = held && req.householdId ? authService.factorAccount(req.householdId, { loginName: held.owner }) : null;
    if (!Number.isSafeInteger(user?.credentialRevision)) return refuseDevice(req, res, logger, deviceLost);
    // The device's token is in the header, so the session it holds is read from the cookie here.
    const cookieToken = cookieValue(req, SESSION_COOKIE);
    const current = cookieToken ? scopedAuth.accountSessions?.authenticate({
      token: cookieToken, householdId: req.householdId, householdBinding: req.householdBinding,
    }) : null;
    if (current?.actor.id === user.accountId) return res.json({ user: user.username, renewed: false });
    const session = sessionStore.create({ ...user, authMethod: 'device', deviceId: device.deviceId, pairing: held.pairing, userAgent: req.get('user-agent'), ip: req.ip });
    if (!session) return unauthorized(res);
    const bearer = wantsToken(req);
    const token = issueFor(req, res, user, session, bearer);
    if (res.headersSent) return undefined;
    logger?.info?.('auth.device-session.issued', { deviceId: device.deviceId, accountId: user.accountId });
    return res.json({ user: user.username, renewed: true, ...(bearer && { token }) });
  });

  // Admin's own lock on an owned device. The first call answers with a challenge; the
  // device signs it after a finger or its own screen lock, and the second call brings
  // the signature. It unlocks this session only, on the device that holds it.
  router.post('/device-unlock', async (req, res) => {
    const identity = verified(req);
    const deviceId = identity?.session.deviceId;
    if (!identity || req.get('authorization')) return unauthorized(res);
    if (!deviceId || !deviceProofs || !await deviceProofs.hasActiveKey(deviceId, 'unlock')) {
      return res.status(409).json({ code: 'no_device_lock' });
    }
    const about = { deviceId, context: 'admin:unlock', subject: identity.session.id };
    const { proof } = req.body ?? {};
    if (!proof) {
      const issued = deviceProofs.issueChallenge(about);
      return issued.ok ? res.json({ ...about, challenge: issued.challenge }) : unavailable(res);
    }
    const verdict = await deviceProofs.verifyProof({ ...about, proof, needs: 'unlock' });
    const user = authService.factorAccount(req.householdId, { accountId: identity.actor.id });
    if (!verdict.ok || !user || verdict.actor.userId !== user.username) return res.status(403).json({ code: 'not_unlocked' });
    return newSession(req, res, { ...user, authMethod: 'device-unlock', replaceSid: identity.session.id }, false);
  });

  router.get('/context', (req, res) => res.json({
    ...scopedAuth.publicContext(req.householdId),
    // The caller's own session, for a page whose sign-in is only the cookie.
    ...(verified(req) && { user: { sub: req.user.sub, hid: req.user.hid, roles: req.user.roles ?? [] } }),
    ...ownedAnswer(req, deviceOwned, fromHome),
    ...(req.featuresOff?.length && { featuresOff: req.featuresOff }),
    ...(demo && { demo }),
  }));
  router.get('/setup-status', (req, res) => {
    res.json({ needsSetup: scopedAuth.publicContext(req.householdId).needsSetup === true });
  });

  const completeOwner = async (req, res) => {
    if (!scopedAuth.enrollment) return unavailable(res);
    const { username, password, secret } = req.body ?? {};
    if (!validLogin(username, password) || typeof secret !== 'string') {
      return res.status(400).json({ code: 'invalid_bootstrap' });
    }
    const user = await scopedAuth.enrollment.claim({ householdId: req.householdId, loginName: username, password, secret });
    if (user.repairOnly) return res.sendStatus(204);
    return newSession(req, res, user, false);
  };
  router.post('/setup', (req, res) => {
    if (!scopedAuth.publicContext(req.householdId).needsSetup) return res.status(403).json({ code: 'forbidden' });
    return completeOwner(req, res);
  });
  router.post('/claim', completeOwner);

  function resolveSession(identity, activity = false) {
    return sessionStore.resolve({
      householdId: identity.householdId, accountId: identity.actor.id, sid: identity.session.id, activity,
    });
  }

  router.get('/me', async (req, res) => {
    const identity = verified(req);
    if (!identity) return unauthorized(res);
    const { apps, stepUpApps, policyRevision } = await scopedAuth.appsFor(identity);
    const session = resolveSession(identity);
    if (!session || (scopedAuth.isCurrent && !scopedAuth.isCurrent(identity))) return unauthorized(res);
    const { accountId, personId, householdId } = identity.membership;
    const now = scopedAuth.now();
    const offlineGraceMs = scopedAuth.sessionPolicy(householdId).offlineGraceMs;
    const offlineUntil = offlineGraceMs === null ? null : new Date(Math.min(now + offlineGraceMs, session.expiresAt)).toISOString();
    if (!req.get('authorization')) issueFor(req, res, { accountId, personId, householdId }, session);
    if (res.headersSent) return;
    res.json({ householdId, accountId, personId, apps, stepUpApps, policyRevision, offlineUntil, sessionId: session.id, expiresInMs: session.expiresAt - now });
  });

  router.post('/activity', (req, res) => {
    const identity = verified(req);
    if (!identity || req.get('authorization')) return unauthorized(res);
    const session = resolveSession(identity, true);
    if (!session) return unauthorized(res);
    issueFor(req, res, identity.membership, session);
    if (!res.headersSent) res.sendStatus(204);
  });

  router.post('/logout', (req, res) => {
    const identity = verified(req);
    const revoked = identity ? sessionStore.revoke({
      sid: identity.session.id, accountId: identity.actor.id, householdId: identity.householdId,
    }) : false;
    res.set('Set-Cookie', cookie(req, '', 0));
    res.json({ ok: true, revoked });
  });

  const sessionScope = async (req, res, operation) => {
    const identity = verified(req);
    if (!identity) return unauthorized(res);
    const access = sessionsAccess(identity, req.query.scope);
    if (!access) return res.status(400).json({ code: 'invalid_scope' });
    return scopedAuth.accessService.runAuthorized(access.authorization, () => operation(identity, access.selector));
  };

  router.get('/sessions', (req, res) => sessionScope(req, res, (identity, scope) => {
    res.json({ sessions: (scopedAuth.accountSessions ?? sessionStore).list(scope).map(row => ({ ...row, current: row.id === identity.session.id })), revocable: true });
  }));
  router.delete('/sessions/:id', (req, res) => sessionScope(req, res, (identity, scope) => {
    if (req.params.id === 'others') {
      return res.json(sessionStore.revokeAllExcept({ ...scope, accountId: identity.actor.id, sid: identity.session.id }));
    }
    const revoked = scopedAuth.accountSessions?.revoke(scope, req.params.id) ?? sessionStore.revoke({ ...scope, sid: req.params.id });
    if (!revoked) return res.status(404).json({ code: 'unknown_session' });
    return res.json({ revoked: true, id: req.params.id });
  }));

  router.post('/invite', async (req, res) => {
    const identity = verified(req);
    if (!identity) return unauthorized(res);
    if (!scopedAuth.enrollment) return unavailable(res);
    const householdId = identity.householdId;
    const { username } = req.body ?? {};
    const result = await scopedAuth.accessService.runAuthorized(inviteAccess(identity).authorization,
      () => scopedAuth.enrollment.issueInvite({ householdId, loginName: username, invitedBy: identity.actor.id }));
    res.json({ inviteUrl: `/invite/${result.secret}`, recipientCode: result.recipientCode });
  });
  router.get('/invite/:token', async (req, res) => {
    if (!scopedAuth.enrollment) return unavailable(res);
    const result = await scopedAuth.enrollment.lookupInvite({ householdId: req.householdId, secret: req.params.token });
    if (!result) return res.status(404).json({ code: 'invalid_invite' });
    return res.json(result);
  });
  router.post('/invite/:token/accept', async (req, res) => {
    if (!scopedAuth.enrollment) return unavailable(res);
    const { password, existingPassword, recipientCode } = req.body ?? {};
    if (typeof password !== 'string' || !password.length || password.length > 1024) {
      return res.status(400).json({ code: 'invalid_credentials' });
    }
    const user = await scopedAuth.enrollment.acceptInvite({
      householdId: req.householdId, secret: req.params.token, password, existingPassword, recipientCode,
    });
    return newSession(req, res, user, false);
  });

  router.use((error, _req, res, next) => {
    const status = accessErrorStatus(error);
    if (!status) return next(error);
    return res.status(status).json({ code: error.code ?? 'foreign_resource' });
  });
  return router;
}
