/**
 * Notifications API.
 *
 * POST /api/v1/notifications/actions
 *   { notificationId, actionId, reply?, username?, deviceId?, decision?, proof? } — a press
 *   on a notification action from the DaysideStation Android app or relayed by Home
 *   Assistant. Any other key is a 400. The device is the X-Dayside-Device header's
 *   (`fleet:<id>`), else `deviceId`; a body id that disagrees with the header is a 400.
 *   `decision` is what an approval press signed, `{decision: approve|deny, terms?, message?}`
 *   (at most 2 KB as JSON). `proof` is the device-trust proof
 *   `{keyId, nonceId, signedAt, signature}` the press needs (see
 *   __docs/reference/device-trust/README.md); it is checked by the use case, never here.
 *   200 {ok:true}; 400 BAD_REQUEST; 401 DEVICE_UNAUTHORIZED {reason}; 404 ACTION_UNKNOWN;
 *   409 <handler code> (an approval: ALREADY_DECIDED, NOT_AN_APPROVER, TERMS_NOT_ALLOWED,
 *   BIOMETRIC_REQUIRED, MESSAGE_REQUIRED, REQUEST_EXPIRED, ...); 502 ACTION_FAILED when
 *   the owning app threw.
 */
import { recordEmbeddedAuthority } from '#system/http/embeddedAuthority.mjs';
import { Router } from 'express';
import express from 'express';

const ID = /^[A-Za-z0-9_.:-]{1,120}$/;
// Control characters other than tab and newline.
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/;

const FLEET = /^fleet:([A-Za-z0-9_.:-]{1,120})$/;
const BODY_KEYS = new Set(['notificationId', 'actionId', 'reply', 'username', 'deviceId', 'decision', 'proof']);
const DECISION_KEYS = new Set(['decision', 'terms', 'message']);
const MAX_DECISION_BYTES = 2048;

const isMapping = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** A decision as an approval press signs it, or false when it is malformed. */
function decisionOf(value) {
  if (value === null || value === undefined) return null;
  if (!isMapping(value) || Object.keys(value).some((key) => !DECISION_KEYS.has(key))) return false;
  if (value.decision !== 'approve' && value.decision !== 'deny') return false;
  if (value.terms != null && !isMapping(value.terms)) return false;
  if (value.message != null && (typeof value.message !== 'string' || CONTROL.test(value.message))) return false;
  if (new TextEncoder().encode(JSON.stringify(value)).length > MAX_DECISION_BYTES) return false;
  return value;
}

/** The pressing device: the header's id, else the body's; both present must agree. */
function deviceOf(req) {
  const header = req.get?.('x-dayside-device') ?? null;
  const body = req.body?.deviceId ?? null;
  if (body !== null && (typeof body !== 'string' || !ID.test(body))) return { ok: false };
  if (header === null) return { ok: true, id: body };
  const match = FLEET.exec(header);
  if (!match) return { ok: false };
  if (body !== null && body !== match[1]) return { ok: false };
  return { ok: true, id: match[1] };
}

export function createNotificationsRouter({ respondToNotificationAction, logger } = {}) {
  const router = Router();

  router.post('/actions', express.json({ limit: '16kb' }), async (req, res) => {
    const body = isMapping(req.body) ? req.body : {};
    const { notificationId, actionId, reply = null, username = null, proof = null } = body;
    const badReply = reply !== null && (typeof reply !== 'string' || reply.length > 1000 || CONTROL.test(reply));
    const device = deviceOf(req);
    const badProof = proof !== null && (typeof proof !== 'object' || Array.isArray(proof));
    const decision = decisionOf(body.decision);
    if (Object.keys(body).some((key) => !BODY_KEYS.has(key)) || decision === false
      || typeof notificationId !== 'string' || !notificationId || notificationId.length > 120
      || typeof actionId !== 'string' || !ID.test(actionId) || badReply
      || (username !== null && typeof username !== 'string') || !device.ok || badProof) {
      return res.status(400).json({ ok: false, code: 'BAD_REQUEST' });
    }
    try {
      const press = { notificationId, actionId, reply, username };
      if (device.id) press.deviceId = device.id;
      if (proof) press.proof = proof;
      if (decision) press.decision = decision;
      const result = await respondToNotificationAction.execute(press);
      if (result.ok) return res.json({ ok: true });
      const status = result.code === 'ACTION_UNKNOWN' ? 404 : result.code === 'DEVICE_UNAUTHORIZED' ? 401 : 409;
      const out = { ok: false, code: result.code };
      if (status === 401 && result.reason) out.reason = result.reason;
      return res.status(status).json(out);
    } catch (error) {
      logger?.error?.('notification.action.failed', { notificationId, actionId, error: error.message });
      return res.status(502).json({ ok: false, code: 'ACTION_FAILED' });
    }
  });

  if (respondToNotificationAction?.requiresDeviceProof === true) {
    recordEmbeddedAuthority(router, 'notifications', ['post /actions']);
  }
  return router;
}
