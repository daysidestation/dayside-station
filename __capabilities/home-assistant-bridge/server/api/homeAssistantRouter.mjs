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
 * route, so the admin router can share the mount. A pairing's lastSeenAt is
 * touched at most once a minute. /pair allows 5 attempts a minute per IP.
 *
 * @module home-assistant-bridge/api/homeAssistantRouter
 */
import express from 'express';
import { asyncHandler, errorHandlerMiddleware } from '#system/http/middleware/index.mjs';

const BEARER = /^Bearer\s+(\S+)$/i;
const TOUCH_INTERVAL_MS = 60_000;
const PAIR_WINDOW_MS = 60_000;
const PAIR_ATTEMPTS = 5;

function bearerToken(req) {
  const header = req.get('authorization');
  return typeof header === 'string' ? BEARER.exec(header.trim())?.[1] ?? null : null;
}
const retryAfterSeconds = ms => String(Math.max(1, Math.ceil(ms / 1000)));

/**
 * @param {object} deps
 * @param {{manifest: Function, state: Function, fireTrigger: Function}} deps.bridge - HomeAssistantBridge
 * @param {{redeem: Function, verify: Function, touch: Function}} deps.pairings - YamlPairingStore
 * @param {{attach: Function}} deps.hub - StreamHub
 * @param {() => number} deps.now - epoch ms
 * @param {object} [deps.logger]
 */
export function createHomeAssistantRouter({ bridge, pairings, hub, now, logger = null }) {
  if (!bridge || !pairings || !hub) throw new TypeError('createHomeAssistantRouter requires bridge, pairings and hub');
  if (typeof now !== 'function') throw new TypeError('createHomeAssistantRouter requires now');
  const router = express.Router();
  const lastTouch = new Map();
  const pairAttempts = new Map();

  const requirePairing = asyncHandler(async (req, res, next) => {
    const token = bearerToken(req);
    const pairing = token ? await pairings.verify(token) : null;
    if (!pairing) {
      res.status(401).json({ error: 'Home Assistant token is missing or not valid', code: 'HA_TOKEN_INVALID' });
      return;
    }
    req.haPairing = pairing;
    const at = now();
    const last = lastTouch.get(pairing.id);
    if (last === undefined || at - last >= TOUCH_INTERVAL_MS) {
      lastTouch.set(pairing.id, at);
      try {
        await pairings.touch(pairing.id, at);
      } catch (error) {
        logger?.warn?.('home-assistant.pairing.touch_failed', { pairingId: pairing.id, error: error?.message });
      }
    }
    next();
  });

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

  router.post('/pair', asyncHandler(async (req, res) => {
    const wait = pairAttemptWait(req.ip ?? 'unknown');
    if (wait > 0) {
      res.set('Retry-After', retryAfterSeconds(wait));
      res.status(429).json({ error: 'Too many pairing attempts', code: 'PAIRING_RATE_LIMITED' });
      return;
    }
    try {
      const { token, pairingId } = await pairings.redeem({ code: req.body?.code, label: req.body?.label, now: now() });
      res.json({ token, pairingId });
    } catch (error) {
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

  router.use(errorHandlerMiddleware({ shape: 'string' }));
  return router;
}
export default createHomeAssistantRouter;
