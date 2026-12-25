import express from 'express';

/**
 * A browser nobody signed in asks an admin to open one meeting on one screen.
 *
 * Nothing here is a permission: the caller proves nothing, so every route is
 * narrow instead. Only the screens that can open a meeting, only the parents
 * who can answer from their own phone, only a valid invitation, and one open
 * ask per screen. The parent's biometric approval is the authority (see
 * ScreenLaunchApprovals); the invitation never leaves the server's memory,
 * and never reaches a card, the audit or a log.
 *
 *   GET    /screens                          {screens: [{id, label, parents: [{id, name}]}]}
 *   POST   /screens/:deviceId/asks           {approverId, url} -> 201 {askId, expiresAt}
 *   GET    /screens/:deviceId/asks/:askId    {state: pending|opening|launched|failed|denied|expired|closed, ...}
 *   DELETE /screens/:deviceId/asks/:askId    {ok}
 */
const DEVICE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/;
const ASK = /^[a-zA-Z0-9-]{8,64}$/;
const USER = /^[a-zA-Z0-9][a-zA-Z0-9_.@-]{0,127}$/;
const PREFIX = /^\/api\/v1\/meeting-approvals\//i;

const parse = express.json({ limit: '4kb', inflate: false });
const invalid = res => res.status(400).json({ ok: false, code: 'INVALID' });

// Before the general parsers and request logging: a parser exception can quote
// the invitation it failed to read, and must not reach an error reporter.
export function meetingAskBody(req, res, next) {
  if (!PREFIX.test(req.path)) return next();
  res.set('Cache-Control', 'private, no-store');
  if (req.originalUrl.includes('?')) return invalid(res);
  if (req.method !== 'POST') {
    return req.headers['transfer-encoding'] || Number(req.headers['content-length']) > 0 ? invalid(res) : next();
  }
  if (!req.is('application/json')) return invalid(res);
  return parse(req, res, error => (error ? invalid(res) : next()));
}

const KNOWN = new Set(['NOT_ACCEPTED', 'NO_PHONE', 'JUST_ASKED', 'ALREADY_OPEN', 'PHONE_UNAVAILABLE']);

/**
 * @param {object} deps
 * @param {() => object|null} deps.service the ScreenLaunchApprovals of this household, or null
 * @param {() => Array<{id: string, label: string}>} deps.screens screens that can open a meeting
 * @param {string} deps.householdId
 */
export function createMeetingApprovalsRouter({ service, screens, householdId, logger = null }) {
  const router = express.Router();
  router.use((req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    return service() ? next() : res.status(503).json({ ok: false, code: 'UNAVAILABLE' });
  });

  router.get('/screens', async (req, res) => {
    try {
      const out = [];
      for (const screen of screens()) {
        const { parents } = await service().parentsFor(householdId, { deviceId: screen.id });
        if (parents.length) out.push({ id: screen.id, label: screen.label, parents });
      }
      return res.json({ screens: out });
    } catch {
      return res.status(503).json({ ok: false, code: 'UNAVAILABLE' });
    }
  });

  router.post('/screens/:deviceId/asks', async (req, res) => {
    const { deviceId } = req.params;
    const body = req.body;
    if (!DEVICE.test(deviceId) || !body || typeof body !== 'object' || Array.isArray(body)
        || Object.keys(body).sort().join() !== 'approverId,url'
        || typeof body.approverId !== 'string' || !USER.test(body.approverId)
        || typeof body.url !== 'string' || body.url.length > 2048) return invalid(res);
    try {
      const ask = await service().ask(householdId, { deviceId, approverId: body.approverId, url: body.url });
      return res.status(201).json({ ok: true, ...ask });
    } catch (error) {
      if (KNOWN.has(error?.code)) return res.status(error.status ?? 503).json({ ok: false, code: error.code });
      logger?.warn?.('meeting-approvals.ask-failed', { deviceId });
      return res.status(503).json({ ok: false, code: 'UNAVAILABLE' });
    }
  });

  router.get('/screens/:deviceId/asks/:askId', async (req, res) => {
    const { deviceId, askId } = req.params;
    if (!DEVICE.test(deviceId) || !ASK.test(askId)) return invalid(res);
    try {
      return res.json(await service().status(householdId, { deviceId, askId }));
    } catch {
      return res.status(503).json({ ok: false, code: 'UNAVAILABLE' });
    }
  });

  router.delete('/screens/:deviceId/asks/:askId', async (req, res) => {
    const { deviceId, askId } = req.params;
    if (!DEVICE.test(deviceId) || !ASK.test(askId)) return invalid(res);
    try {
      return res.json(await service().cancel(householdId, { deviceId, askId }));
    } catch {
      return res.status(503).json({ ok: false, code: 'UNAVAILABLE' });
    }
  });

  return router;
}
