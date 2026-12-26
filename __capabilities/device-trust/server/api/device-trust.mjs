/**
 * Device trust HTTP API, mounted at /api/v1/device-trust. Receives wired use
 * cases from the capability's composition; imports none.
 *
 * A device's own calls carry `X-Dayside-Device: fleet:<id>` and its inbox token
 * as the bearer (AuthorizeDeviceCaller); the permission gate passes them through
 * (`device_routes`). The owner's calls are a household admin's session.
 *
 *   POST /devices/:deviceId/challenges          device  {context: "enroll"} → {id, nonce, expiresAt}
 *   POST /devices/:deviceId/keys                device  enroll a key → 202 {status: "pending"}
 *   GET  /devices/:deviceId/keys                device or owner → {keys: [...]}
 *   GET  /keys                                  owner   → {keys: [...]}
 *   POST /devices/:deviceId/keys/:keyId/confirm owner
 *   POST /devices/:deviceId/keys/:keyId/revoke  owner   {reason?}
 *
 * Answers never hold a public key, a nonce other than the one just issued, or a
 * token. Reference: __docs/reference/device-trust/README.md
 *
 * @module device-trust/api/device-trust
 */
import { recordEmbeddedAuthority } from '#system/http/embeddedAuthority.mjs';
import express from 'express';
import { asyncHandler } from '#system/http/middleware/index.mjs';

const BEARER = /^Bearer\s+(\S+)$/i;
const OWNER_ROLES = new Set(['owner', 'sysadmin', 'admin']);
/** The contexts a device may ask a challenge for over HTTP; the others ride a push, a 428 or the bus. */
const HTTP_CHALLENGE_CONTEXTS = new Set(['enroll']);

const DEVICE_ID = /^[A-Za-z0-9._-]{1,96}$/;
const ENROLL_STATUS = { INVALID_REQUEST: 400, ATTESTATION_INVALID: 400, KEY_EXISTS: 409 };
const MANAGE_STATUS = { KEY_UNKNOWN: 404, KEY_NOT_PENDING: 409, KEY_ALREADY_REVOKED: 409, CONFIRMER_REQUIRED: 400 };

function bearerToken(req) {
  const header = req.get?.('authorization') ?? req.headers?.authorization;
  return typeof header === 'string' ? BEARER.exec(header.trim())?.[1] ?? null : null;
}

const ownerName = (req) => {
  const roles = req.roles ?? req.user?.roles ?? [];
  const name = req.user?.sub;
  return roles.some((role) => OWNER_ROLES.has(role)) && typeof name === 'string' && name ? name : null;
};

/**
 * @param {Object} deps
 * @param {{execute: Function}} deps.authorizeCaller - AuthorizeDeviceCaller
 * @param {{execute: Function}} deps.issueChallenge - IssueChallenge
 * @param {{execute: Function}} deps.enrollKey - EnrollDeviceKey
 * @param {{execute: Function}} deps.listKeys - ListDeviceKeys
 * @param {{execute: Function}} deps.confirmKey - ConfirmDeviceKey
 * @param {{execute: Function}} deps.revokeKey - RevokeDeviceKey
 * @param {{execute: Function}} deps.markLost - MarkDeviceLost
 */
export function createDeviceTrustRouter({ authorizeCaller, issueChallenge, enrollKey, listKeys, confirmKey, revokeKey, markLost }) {
  if (!authorizeCaller || !issueChallenge || !enrollKey || !listKeys || !confirmKey || !revokeKey || !markLost) {
    throw new TypeError('createDeviceTrustRouter requires every use case');
  }
  const router = express.Router();
  router.use((req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });

  const deviceCaller = (req, res) => {
    const verdict = authorizeCaller.execute({
      deviceId: req.params.deviceId, deviceHeader: req.get?.('x-dayside-device') ?? null, token: bearerToken(req),
    });
    if (verdict.ok) return true;
    // `device_lost` answers the device's own token only, and the app acts on it.
    res.status(verdict.code === 'device_lost' ? 403 : 401).json({ ok: false, code: verdict.code });
    return false;
  };

  const owner = (req, res) => {
    const name = ownerName(req);
    if (name) return name;
    res.status(req.user ? 403 : 401).json({ ok: false, code: 'OWNER_REQUIRED' });
    return null;
  };

  router.post('/devices/:deviceId/challenges', asyncHandler(async (req, res) => {
    if (!deviceCaller(req, res)) return;
    const context = req.body?.context;
    if (!HTTP_CHALLENGE_CONTEXTS.has(context)) return res.status(400).json({ ok: false, code: 'CONTEXT_UNKNOWN' });
    const result = issueChallenge.execute({ deviceId: req.params.deviceId, context });
    if (!result.ok) return res.status(400).json(result);
    return res.json({ ok: true, ...result.challenge });
  }));

  router.post('/devices/:deviceId/keys', asyncHandler(async (req, res) => {
    if (!deviceCaller(req, res)) return;
    const body = req.body ?? {};
    const result = await enrollKey.execute({
      deviceId: req.params.deviceId, keyId: body.keyId, purpose: body.purpose, challengeId: body.challengeId,
      publicKey: body.publicKey, attestationChain: body.attestationChain,
    });
    if (!result.ok) return res.status(ENROLL_STATUS[result.code] ?? 400).json(result);
    return res.status(202).json({ ok: true, status: result.status, key: result.key });
  }));

  router.get('/devices/:deviceId/keys', asyncHandler(async (req, res) => {
    if (bearerToken(req)) {
      if (!deviceCaller(req, res)) return;
    } else if (!owner(req, res)) {
      return;
    }
    const { deviceId } = req.params;
    return res.json({ ok: true, keys: await listKeys.execute({ deviceId }), lost: listKeys.lost(deviceId) });
  }));

  router.get('/keys', asyncHandler(async (req, res) => {
    if (!owner(req, res)) return;
    return res.json({ ok: true, keys: await listKeys.execute({ deviceId: null }) });
  }));

  router.post('/devices/:deviceId/keys/:keyId/confirm', asyncHandler(async (req, res) => {
    const by = owner(req, res);
    if (!by) return;
    const result = await confirmKey.execute({ deviceId: req.params.deviceId, keyId: req.params.keyId, by });
    return res.status(result.ok ? 200 : MANAGE_STATUS[result.code] ?? 400).json(result);
  }));

  router.post('/devices/:deviceId/keys/:keyId/revoke', asyncHandler(async (req, res) => {
    const by = owner(req, res);
    if (!by) return;
    const reason = typeof req.body?.reason === 'string' && req.body.reason.length <= 80 ? req.body.reason : 'revoked';
    const result = await revokeKey.execute({ deviceId: req.params.deviceId, keyId: req.params.keyId, by, reason });
    return res.status(result.ok ? 200 : MANAGE_STATUS[result.code] ?? 400).json(result);
  }));

  router.put('/devices/:deviceId/lost', asyncHandler(async (req, res) => {
    const by = owner(req, res);
    if (!by) return;
    if (!DEVICE_ID.test(req.params.deviceId)) return res.status(400).json({ ok: false, code: 'INVALID_REQUEST' });
    const result = await markLost.execute({ deviceId: req.params.deviceId, lost: req.body?.lost, by });
    return res.status(result.ok ? 200 : 400).json(result);
  }));

  recordEmbeddedAuthority(router, 'device-trust', [
    'post /devices/:deviceId/challenges',
    'post /devices/:deviceId/keys',
    'get /devices/:deviceId/keys',
    'get /keys',
    'post /devices/:deviceId/keys/:keyId/confirm',
    'post /devices/:deviceId/keys/:keyId/revoke',
    'put /devices/:deviceId/lost',
  ]);
  return router;
}

export default createDeviceTrustRouter;
