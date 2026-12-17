/**
 * Home Assistant bridge HTTP API: the routes a paired Home Assistant calls,
 * mounted at /api/v1/home-assistant. Receives wired services from the
 * capability's composition; imports none.
 *
 *   POST /pair                 {code, label} → {token, pairingId}   (no bearer)
 *   GET  /manifest             the exposed entities
 *   GET  /state                their current state
 *   GET  /stream               Server-Sent Events (Last-Event-ID resumes)
 *   POST /triggers/:uniqueId   press an inbound trigger → 202 {accepted:true}
 *
 * Every route but /pair needs `Authorization: Bearer <token>` from a pairing;
 * a missing or unknown token gets 401 HA_TOKEN_INVALID. The check is per
 * route, so the admin router can share the mount. Pairings are per
 * household: /pair redeems into, and the bearer is checked against, only the
 * request household's store, so a token from one household is 401 in another.
 * A request with no resolved household fails closed: 400 HOUSEHOLD_REQUIRED.
 * A pairing's lastSeenAt is touched at most once a minute.
 *
 * The scheme is matched case-insensitively (`bearer <token>` works); the token
 * is one run of non-space characters, so `Bearer`, `Basic …` and
 * `Bearer a b` are all 401. HEAD /stream answers 200 without attaching.
 *
 * A state-gates POLICY_UNAVAILABLE (no usable policy) is 503 with its code,
 * logged as a warning rather than an unexpected error.
 *
 * /pair allows 5 attempts a minute per IP. That limiter is defense in depth
 * only: with `trust proxy`, req.ip comes from X-Forwarded-For and is spoofable
 * on the LAN. The control is the code itself: 8 characters, single use, valid
 * for 10 minutes, created by an admin.
 *
 * Mounting: this router and the admin router share /api/v1/home-assistant,
 * this one first (bridgeRouter.mjs). Its error handler is scoped to its own
 * paths, so it never answers /admin/* errors. In the permission gate only
 * `home-assistant/admin/*` is mapped (admin-only, see
 * withHomeAssistantBridgeAuthenticationConfiguration); the token routes here
 * are left unmapped, with no `device_routes` exemption, because HA sends no
 * fleet device header. So `requirePairing` is the only control on them: any
 * route added here, except /pair, must sit behind it.
 *
 * @module home-assistant-bridge/api/homeAssistantRouter
 */
import { recordEmbeddedAuthority } from '#system/http/embeddedAuthority.mjs';
import express from 'express';
import { asyncHandler, errorHandlerMiddleware } from '#system/http/middleware/index.mjs';

const BEARER = /^Bearer\s+(\S+)$/i;
const TOUCH_INTERVAL_MS = 60_000;
const PAIR_WINDOW_MS = 60_000;
const PAIR_ATTEMPTS = 5;
const HA_PATHS = ['/pair', '/manifest', '/state', '/stream', '/triggers'];

function bearerToken(req) {
  const header = req.get('authorization');
  return typeof header === 'string' ? BEARER.exec(header.trim())?.[1] ?? null : null;
}
const retryAfterSeconds = ms => String(Math.max(1, Math.ceil(ms / 1000)));

/**
 * @param {object} deps
 * @param {{manifest: Function, state: Function, fireTrigger: Function}} deps.bridge - HomeAssistantBridge
 * @param {(hid: string) => {redeem: Function, verify: Function, touch: Function}} deps.pairingsFor - the household's YamlPairingStore
 * @param {{attach: Function}} deps.hub - StreamHub
 * @param {() => number} deps.now - epoch ms
 * @param {object} [deps.logger]
 */
export function createHomeAssistantRouter({ bridge, pairingsFor, hub, now, logger = null }) {
  if (!bridge || !hub) throw new TypeError('createHomeAssistantRouter requires bridge and hub');
  if (typeof pairingsFor !== 'function') throw new TypeError('createHomeAssistantRouter requires pairingsFor');
  if (typeof now !== 'function') throw new TypeError('createHomeAssistantRouter requires now');
  const router = express.Router();
  const lastTouch = new Map();
  const pairAttempts = new Map();

  const householdRequired = (req, res, next) => {
    if (typeof req.householdId === 'string' && req.householdId) return next();
    res.status(400).json({ error: 'No household was resolved for this request', code: 'HOUSEHOLD_REQUIRED' });
  };

  const verifyPairing = asyncHandler(async (req, res, next) => {
    const token = bearerToken(req);
    const pairings = pairingsFor(req.householdId);
    const pairing = token ? await pairings.verify(token) : null;
    if (!pairing) {
      res.status(401).json({ error: 'Home Assistant token is missing or not valid', code: 'HA_TOKEN_INVALID' });
      return;
    }
    req.haPairing = pairing;
    const at = now();
    const touchKey = `${req.householdId}\u0000${pairing.id}`;
    const last = lastTouch.get(touchKey);
    if (last === undefined || at - last >= TOUCH_INTERVAL_MS) {
      lastTouch.set(touchKey, at);
      try {
        await pairings.touch(pairing.id, at);
      } catch (error) {
        logger?.warn?.('home-assistant.pairing.touch_failed', { pairingId: pairing.id, error: error?.message });
      }
    }
    next();
  });

  const requirePairing = [householdRequired, verifyPairing];

  /** @returns {number} ms until another attempt is allowed, 0 when allowed now (and counted) */
  function pairAttemptWait(ip) {
    const at = now();
    for (const [key, times] of pairAttempts) {
      if (!times.some(t => at - t < PAIR_WINDOW_MS)) pairAttempts.delete(key);
    }
    const recent = (pairAttempts.get(ip) ?? []).filter(t => at - t < PAIR_WINDOW_MS);
    if (recent.length >= PAIR_ATTEMPTS) return PAIR_WINDOW_MS - (at - recent[0]);
    recent.push(at);
    pairAttempts.set(ip, recent);
    return 0;
  }

  router.post('/pair', householdRequired, asyncHandler(async (req, res) => {
    const wait = pairAttemptWait(req.ip ?? 'unknown');
    if (wait > 0) {
      res.set('Retry-After', retryAfterSeconds(wait));
      res.status(429).json({ error: 'Too many pairing attempts', code: 'PAIRING_RATE_LIMITED' });
      return;
    }
    try {
      const label = typeof req.body?.label === 'string' && req.body.label.trim() ? req.body.label : undefined;
      const { token, pairingId } = await pairingsFor(req.householdId).redeem({ code: req.body?.code, label, now: now() });
      res.json({ token, pairingId });
    } catch (error) {
      // A bad code is the expected refusal here and is 401, not the 403 an AuthorizationError maps to.
      if (error?.code !== 'PAIRING_CODE_INVALID') throw error;
      res.status(401).json({ error: error.message, code: error.code });
    }
  }));

  router.get('/manifest', requirePairing, asyncHandler(async (req, res) => {
    res.json(await bridge.manifest(req.householdId));
  }));

  router.get('/state', requirePairing, asyncHandler(async (req, res) => {
    res.json(await bridge.state(req.householdId));
  }));

  // A HEAD (a probe) gets the status only: attaching would hold the request open.
  router.head('/stream', requirePairing, (_req, res) => { res.status(200).end(); });

  router.get('/stream', requirePairing, (req, res) => {
    hub.attach(res, { hid: req.householdId, pairingId: req.haPairing.id, lastEventId: req.get('last-event-id') });
  });

  router.post('/triggers/:uniqueId', requirePairing, asyncHandler(async (req, res) => {
    try {
      res.status(202).json(await bridge.fireTrigger(req.householdId, req.params.uniqueId));
    } catch (error) {
      if (error?.name !== 'RateLimitError' && error?.code !== 'TRIGGER_RATE_LIMITED') throw error;
      res.set('Retry-After', retryAfterSeconds(error.retryAfterMs ?? 1000));
      res.status(429).json({ error: error.message, code: error.code });
    }
  }));

  // State Gates with no usable policy is an expected outage (the admin fixes
  // the policy), not a crash: answer 503 and log a warning without a stack.
  router.use(HA_PATHS, (error, req, res, next) => {
    if (error?.code !== 'POLICY_UNAVAILABLE' || res.headersSent) return next(error);
    logger?.warn?.('home-assistant.state-gates.unavailable', { householdId: req.householdId, path: req.originalUrl.split('?')[0], code: error.code });
    res.status(503).json({ error: 'State Gates policy is unavailable', code: error.code });
  });
  router.use(HA_PATHS, errorHandlerMiddleware({ shape: 'string' }));
  recordEmbeddedAuthority(router, 'home-assistant', [
    'post /pair',
    'get /manifest',
    'get /state',
    'head /stream',
    'get /stream',
    'post /triggers/:uniqueId',
  ]);
  return router;
}
export default createHomeAssistantRouter;
