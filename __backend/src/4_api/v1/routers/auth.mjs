// __backend/src/4_api/v1/routers/auth.mjs
import express from 'express';
import { signToken, verifyToken } from '#system/auth/jwt.mjs';
import { asyncHandler } from '#system/http/middleware/index.mjs';
import { expandRolesToApps } from '../../middleware/permissionGate.mjs';
import { cookieValue } from '../../middleware/tokenResolver.mjs';
import { liveActionAllowed } from '../../middleware/liveBrowserAccess.mjs';
import { markRouterChoice } from '#system/http/terminalHttpMount.mjs';
import { ownedAnswer, presentedDevice, refuseDevice, wantsToken } from './deviceSession.mjs';
import { arrivesFromHome } from '#system/http/homeArrival.mjs';
import { createScopedSessionRouter } from './scopedSessions.mjs';

const CLAIM_ERRORS = Object.freeze({
  invalid_password: 400, setup_complete: 403, no_live_code: 403, expired_code: 403, invalid_code: 403,
  administrator_required: 403, store_unreadable: 503,
});

export function createAuthRouter({ authService, jwtSecret, jwtConfig, authPublicContext, roles = {}, scopedAuth = null, sessionStore = null, deviceOwner = null, deviceOwned = null, fromHome = arrivesFromHome, deviceLost = null, deviceProofs = null, demo = false, logger = console }) {
  if (scopedAuth) {
    const scoped = createScopedSessionRouter({ authService: scopedAuth.authService ?? authService, sessionStore, scopedAuth, deviceOwner, deviceOwned, fromHome, deviceLost, deviceProofs, demo, logger });
    if (!scopedAuth.enabledFor) return scoped;
    const legacy = createAuthRouter({ authService, jwtSecret, jwtConfig, authPublicContext, roles, sessionStore, deviceOwner, deviceOwned, fromHome, deviceLost, demo, logger });
    return express.Router().use(markRouterChoice((req, res, next) => (scopedAuth.enabledFor(req) ? scoped : legacy)(req, res, next), scoped));
  }
  const router = express.Router();

  // 30 days, renewed on every issue. The JWT itself is configured `10y`, which
  // is effectively permanent — fine for a token that establishes identity
  // rather than guarding a perimeter, but a browser session should not outlive
  // the machine it was opened on. The cookie is the shorter of the two on
  // purpose; revoking before it lapses needs the server-side session record
  // that Admin's revoke list will add.
  const SESSION_COOKIE = 'dayside_session';
  const SESSION_MAX_AGE = 30 * 24 * 60 * 60;

  // Path=/ because ONE sign-in must cover every adult app — /admin, /finance,
  // /health, /feed, the teacher console. Scoping it to /api/v1/auth (the way
  // the teacher cookie scopes to /api/v1/school) would make it useless for the
  // thing it exists to do. SameSite=Lax so an ordinary navigation carries it
  // while a cross-site POST does not.
  const sessionCookie = (req, token) => {
    const secure = req.secure || req.get('x-forwarded-proto') === 'https';
    return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; Max-Age=${SESSION_MAX_AGE}`
      + `; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
  };

  /** Issue the token AND set it as the browser session. Returns the session token;
   *  callers return THAT in the body, because the browser stores the body token and
   *  sends it as a Bearer header, which wins over the cookie — a body token without
   *  the sid fails every live-session check (triage looped on its login screen).
   *  Every path that mints a
   *  token signs the person in; returning one without the cookie is what left
   *  each app to store and attach it itself. */
  const issueSession = (req, res, user, token, deviceId = null, pairing = null) => {
    // The cookie carries a token naming a REVOCABLE session, when there is a
    // store to revoke against. Without one it carries the caller's token
    // unchanged, so a deployment with no session store still signs people in.
    let cookieToken = token;
    if (sessionStore) {
      const { id } = sessionStore.create({
        username: user.username,
        userAgent: req.get('user-agent') ?? null,
        ip: req.ip ?? null,
        deviceId, pairing,
      });
      cookieToken = issueToken(user, id);
    }
    res.set('Set-Cookie', sessionCookie(req, cookieToken));
    logger.info('auth.session.issued', { username: user.username ?? user, maxAgeSec: SESSION_MAX_AGE });
    return cookieToken;
  };

  function issueToken(user, sid = null) {
    return signToken(
      { sub: user.username, hid: user.householdId, roles: user.roles, ...(sid ? { sid } : {}) },
      jwtSecret,
      { issuer: jwtConfig.issuer, expiresIn: jwtConfig.expiry, algorithm: jwtConfig.algorithm }
    );
  }

  // GET /auth/setup-status
  router.get('/setup-status', (req, res) => {
    res.json({ needsSetup: authService.needsSetup() });
  });

  // POST /auth/token — login
  router.post('/token', asyncHandler(async (req, res) => {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: 'Missing required fields: username, password' });
    }

    const user = await authService.login(username, password);
    if (!user) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const token = issueToken(user);
    const sessionToken = issueSession(req, res, user, token);
    logger.info('auth.token.issued', { username });
    res.json({ token: sessionToken });
  }));

  // POST /auth/device-session — a device somebody owns signs its own web pages in
  // as that person (devices.yml `owner:`). It proves itself with its own device
  // token. A household device has no owner and never gets a session.
  // __docs/reference/devices/ownership.md
  router.post('/device-session', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const device = presentedDevice(req);
    const owned = device && await deviceOwner?.(device);
    const user = owned ? authService.accountForDeviceOwner(owned.owner, device.householdId) : null;
    if (!user) return refuseDevice(req, res, logger, deviceLost);
    // One session per install: a cookie that still works is kept, so opening the app
    // does not add a row to the list of signed-in devices each time.
    const held = verifyToken(cookieValue(req, SESSION_COOKIE), jwtSecret, { issuer: jwtConfig.issuer, algorithms: [jwtConfig.algorithm] });
    if (held?.sid && held.sub === user.username && sessionStore?.isActive(held.sid)) return res.json({ user: user.username, renewed: false });
    const token = issueSession(req, res, user, issueToken(user), device.deviceId, owned.pairing);
    const bearer = wantsToken(req);
    if (bearer) res.removeHeader('Set-Cookie');
    logger.info('auth.device-session.issued', { deviceId: device.deviceId, username: user.username });
    return res.json({ user: user.username, renewed: true, ...(bearer && { token }) });
  }));

  // POST /auth/logout — drop the browser session.
  // The token stays valid (it is a 10y JWT and nothing revokes it yet); this
  // clears the transport, which is what "sign out on this device" means until
  // the session record lands. Says so rather than implying more.
  router.post('/logout', (req, res) => {
    // Revokes the RECORD as well as clearing the transport. Without the record
    // this cleared a cookie while leaving a ten-year token valid for anyone who
    // had copied it — which is signing out in appearance only.
    const revoked = req.user?.sid && sessionStore ? sessionStore.revoke(req.user.sid) : false;
    res.set('Set-Cookie', 'dayside_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax');
    logger.info('auth.session.cleared', { revoked });
    res.json({ ok: true, revoked });
  });

  // Signed-in accounts manage their own devices; an administrator manages everyone's.
  // This reads the account's own roles: `req.roles` also holds the sysadmin
  // role every home-network request gets.
  const isAdministrator = req => {
    const apps = expandRolesToApps(req.user.roles || [], roles);
    return apps.includes('*') || apps.includes('admin');
  };
  const sessionsFor = req => sessionStore.list().filter(row => isAdministrator(req) || row.username === req.user.sub);

  // GET /auth/sessions — signed-in devices, newest first.
  router.get('/sessions', (req, res) => {
    if (!req.user) return res.status(401).json({ error: 'Authentication required' });
    if (!sessionStore) return res.json({ sessions: [], revocable: false });
    res.json({
      sessions: sessionsFor(req).map(row => ({ ...row, current: row.id === req.user.sid })),
      revocable: true,
    });
  });

  // DELETE /auth/sessions/:id — sign one device out. `?others=1` signs out
  // every device but this one, which is the button you want after losing a
  // phone and the only one that does not require identifying it in a list.
  router.delete('/sessions/:id', (req, res) => {
    if (!req.user) return res.status(401).json({ error: 'Authentication required' });
    if (!sessionStore) return res.status(503).json({ error: 'Sessions are not revocable on this deployment' });
    if (req.params.id === 'others') {
      if (isAdministrator(req)) return res.json(sessionStore.revokeAllExcept(req.user.sid));
      const removed = sessionsFor(req).filter(row => row.id !== req.user.sid && sessionStore.revoke(row.id)).length;
      return res.json({ removed });
    }
    const revoked = sessionsFor(req).some(row => row.id === req.params.id) && sessionStore.revoke(req.params.id);
    if (!revoked) return res.status(404).json({ error: 'No such session' });
    res.json({ revoked: true, id: req.params.id });
  });

  // POST /auth/claim — first boot: set the administrator's password with the
  // one-time code issued by tools/cli/setup-code.cli.mjs on this machine.
  router.post('/claim', asyncHandler(async (req, res) => {
    const { username, password, code } = req.body ?? {};
    if (![username, password, code].every(value => typeof value === 'string' && value)) {
      return res.status(400).json({ code: 'missing_fields', error: 'Missing required fields: username, password, code' });
    }

    let user;
    try {
      user = await authService.claim({ username, password, code });
    } catch (err) {
      const status = CLAIM_ERRORS[err.code];
      if (!status) throw err;
      logger.warn?.('auth.claim.refused', { code: err.code });
      return res.status(status).json({ code: err.code, error: err.message });
    }

    // Re-read auth config for fresh JWT secret (may have just been created)
    const freshAuthConfig = authService.getAuthConfig();
    const token = signToken(
      { sub: user.username, hid: user.householdId, roles: user.roles },
      freshAuthConfig.jwt.secret,
      { issuer: freshAuthConfig.jwt.issuer, expiresIn: freshAuthConfig.jwt.expiry, algorithm: freshAuthConfig.jwt.algorithm }
    );
    const sessionToken = issueSession(req, res, user, token);
    logger.info('auth.claim.complete', { username });
    res.json({ token: sessionToken });
  }));

  // GET /auth/context — public household info for login screen
  router.get('/context', (req, res) => {
    const needsSetup = authService.needsSetup();
    const context = authPublicContext.get({ householdId: req.householdId || null, needsSetup });

    res.json({
      householdId: context.householdId,
      householdName: context.householdName,
      authMethod: 'password',
      ...(req.browserAccess && { browserAccess: req.browserAccess }),
      // The caller's own session, for a page whose sign-in is only the cookie.
      ...(req.user?.sid && { user: { sub: req.user.sub, hid: req.user.hid, roles: req.user.roles ?? [] } }),
      ...ownedAnswer(req, deviceOwned, fromHome),
      ...(req.featuresOff?.length && { featuresOff: req.featuresOff }),
      ...(demo && { demo }),
      isLocal: req.isLocal || false,
      needsSetup,
      setupAdmin: context.setupAdmin
    });
  });

  // An invite lets whoever holds the link set that account's password, so only
  // an administrator may create one.
  const mayInvite = req => liveActionAllowed(req, 'access.invite.manage') || isAdministrator(req);

  // POST /auth/invite — generate invite link
  router.post('/invite', asyncHandler(async (req, res) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    if (!mayInvite(req)) {
      logger.warn?.('auth.invite.refused', { user: req.user.sub });
      return res.status(403).json({ code: 'forbidden', error: 'Only an administrator can create an invite' });
    }

    const { username } = req.body;
    if (!username) {
      return res.status(400).json({ error: 'Missing required field: username' });
    }

    let token;
    try {
      ({ token } = await authService.generateInvite(username, req.user.sub));
    } catch (error) {
      if (error.code !== 'owner_only') throw error;
      return res.status(403).json({ code: 'owner_only', error: 'Only the owner can invite an administrator or the owner' });
    }
    logger.info('auth.invite.created', { username, invitedBy: req.user.sub });
    res.json({ inviteUrl: `/invite/${token}` });
  }));

  // GET /auth/invite/:token — validate invite
  router.get('/invite/:token', (req, res) => {
    const result = authService.resolveInviteToken(req.params.token);
    if (!result) {
      return res.status(404).json({ error: 'Invalid or expired invite' });
    }
    res.json(result);
  });

  // POST /auth/invite/:token/accept — set password via invite
  router.post('/invite/:token/accept', asyncHandler(async (req, res) => {
    const { password, displayName } = req.body;
    if (!password) {
      return res.status(400).json({ error: 'Missing required field: password' });
    }

    try {
      const user = await authService.acceptInvite(req.params.token, { password, displayName });
      const token = issueToken(user);
      const sessionToken = issueSession(req, res, user, token);
      logger.info('auth.invite.accepted', { username: user.username });
      res.json({ token: sessionToken });
    } catch (err) {
      return res.status(404).json({ error: 'Invalid or expired invite' });
    }
  }));

  return router;
}

export default createAuthRouter;
