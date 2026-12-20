/**
 * Approvals HTTP API, mounted at /api/v1/approvals. Receives wired use cases
 * from the capability's composition; imports none.
 *
 *   POST /requests        {type, subjectId, deviceId, item?, note?}
 *                         201 {requestId, status, expiresAt}
 *                         400 BAD_REQUEST | ITEM_INVALID | NOTE_INVALID   403 REQUESTER_NOT_ALLOWED | SUBJECT_NOT_ALLOWED
 *                         404 UNKNOWN_TYPE   409 ALREADY_OPEN | LIMIT_REACHED   503 TYPE_NOT_WIRED
 *   GET  /requests/:id    {requestId, status, terms, message, decidedBy, expiresAt, validUntil, ...}   404 REQUEST_UNKNOWN
 *   GET  /grants?subject=&entitlement=   {grants: [{requestId, type, terms, validUntil}]}
 *
 * The requesting device is the X-Dayside-Device header's (`fleet:<id>`), else
 * the body's `deviceId`; both present must agree. Kiosk calls are trusted on the
 * house network: a forged request costs a notification, never a grant, and the
 * type's limits bound it. Approvers decide through the notification action door,
 * never here. Reference: __docs/reference/state-gates/approvals.md
 *
 * @module approvals/api/approvals
 */
import express from 'express';
import { asyncHandler } from '#system/http/middleware/index.mjs';

const ID = /^[A-Za-z0-9_.:-]{1,96}$/;
const FLEET = /^fleet:([A-Za-z0-9_.:-]{1,96})$/;
const REQUEST_KEYS = new Set(['type', 'subjectId', 'deviceId', 'item', 'note']);
const RAISE_STATUS = {
  BAD_REQUEST: 400, ITEM_INVALID: 400, NOTE_INVALID: 400,
  REQUESTER_NOT_ALLOWED: 403, SUBJECT_NOT_ALLOWED: 403,
  UNKNOWN_TYPE: 404, ALREADY_OPEN: 409, LIMIT_REACHED: 409, TYPE_NOT_WIRED: 503,
};

function deviceOf(req) {
  const header = req.get?.('x-dayside-device') ?? null;
  const body = req.body?.deviceId ?? null;
  if (body !== null && (typeof body !== 'string' || !ID.test(body))) return null;
  if (header === null) return body;
  const match = FLEET.exec(header);
  if (!match || (body !== null && body !== match[1])) return null;
  return match[1];
}

/**
 * @param {Object} deps
 * @param {{execute: Function}} deps.raise - RaiseApprovalRequest
 * @param {{execute: Function}} deps.get - GetApprovalRequest
 * @param {{execute: Function}} deps.grants - ListActiveGrants
 */
export function createApprovalsRouter({ raise, get, grants }) {
  if (!raise || !get || !grants) throw new TypeError('createApprovalsRouter requires raise, get and grants');
  const router = express.Router();
  router.use((req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });

  router.post('/requests', express.json({ limit: '4kb' }), asyncHandler(async (req, res) => {
    const body = req.body;
    const deviceId = deviceOf(req);
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((key) => !REQUEST_KEYS.has(key))
      || typeof body.type !== 'string' || !ID.test(body.type) || typeof body.subjectId !== 'string' || !ID.test(body.subjectId) || !deviceId) {
      return res.status(400).json({ ok: false, code: 'BAD_REQUEST' });
    }
    // Only the authenticated tablet flow may supply the device identity and card label.
    if (body.type === 'tablet.escape') {
      return res.status(403).json({ ok: false, code: 'REQUESTER_NOT_ALLOWED' });
    }
    const result = await raise.execute({ type: body.type, subjectId: body.subjectId, deviceId, item: body.item ?? null, note: body.note ?? null });
    if (result.ok) return res.status(201).json({ requestId: result.requestId, status: result.status, expiresAt: new Date(result.expiresAt).toISOString() });
    return res.status(RAISE_STATUS[result.code] ?? 409).json({ ok: false, code: result.code });
  }));

  router.get('/requests/:requestId', asyncHandler(async (req, res) => {
    const result = await get.execute(req.params.requestId);
    if (!result.ok) return res.status(404).json({ ok: false, code: result.code });
    return res.json(result.request);
  }));

  router.get('/grants', asyncHandler(async (req, res) => {
    const subjectId = req.query?.subject;
    const entitlement = req.query?.entitlement ?? null;
    if (typeof subjectId !== 'string' || !ID.test(subjectId) || (entitlement !== null && (typeof entitlement !== 'string' || !ID.test(entitlement)))) {
      return res.status(400).json({ ok: false, code: 'BAD_REQUEST' });
    }
    return res.json({ grants: await grants.execute({ subjectId, entitlement }) });
  }));

  return router;
}

export default createApprovalsRouter;
