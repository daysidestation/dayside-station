/**
 * Audio mix API, mounted under `/api/v1/device` (by the device router):
 *
 *   GET  /:deviceId/mix          the Device Mix view                 200 | 404
 *   PUT  /:deviceId/mix          { channel, level?|step?, muted?|toggleMute?, origin = 'remote' (remote|local-touch|local-key),
 *                                  revision?, commandId? }
 *                                → { ok, appliedAs }                 200 | 400 | 404 | 409 | 422
 *   POST /:deviceId/mix/import   { channels, contentTrims, version?, replaces?: { channels?: {<ch>: [{level, muted?}]},
 *                                  contentTrims?: {<selector>: [dB]} } } → { ok, seeded, view }   200 | 400 | 404
 *                                (once per version; a newer version repairs only values an older import
 *                                left untouched — see SeedDeviceMix)
 *   PUT  /:deviceId/mix/surface  { app, channels } → view            200 | 400 | 404
 *   PUT  /:deviceId/mix/content-trim { selector, db, origin = 'local-touch' }
 *                                → { ok, selector, db, previous, view }  200 | 400 | 404
 *                                (the screen's volume control of what is playing; see SetContentTrim)
 *
 * Refusals answer `buildErrorBody` with the refusal code:
 * INVALID_VALUE 400, DEVICE_NOT_FOUND 404, NO_MIX 404 (a known device that
 * has no mix: no `mix:` block and no declared surface), MIX_LOCKED 409,
 * UNKNOWN_CHANNEL / CHANNEL_NOT_DECLARED 422.
 */
import express from 'express';
import { asyncHandler } from '#system/http/middleware/index.mjs';
import { buildErrorBody } from '#shared/contracts/media/errors.mjs';
import { validateMixValue, pickMixValue, isContentTrimValue, MIX_REFUSAL_HTTP_STATUS } from '#shared/contracts/audio-mix/mixCommand.mjs';

const MESSAGES = Object.freeze({
  INVALID_VALUE: 'Invalid mix value',
  DEVICE_NOT_FOUND: 'Device not found',
  NO_MIX: 'This device has no sound mix',
  MIX_LOCKED: 'That dial is locked on this screen',
  UNKNOWN_CHANNEL: 'Unknown channel',
  CHANNEL_NOT_DECLARED: 'This screen has no such channel',
  TRIMS_UNREADABLE: 'The content trims file cannot be read',
});

// Origins a caller may claim over HTTP. `system` and `migration` are the
// server's own (a migration arrives through POST …/import).
const HTTP_ORIGINS = Object.freeze(['remote', 'local-touch', 'local-key']);

const isRecord = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const refuse = (res, code, details) => res.status(MIX_REFUSAL_HTTP_STATUS[code] ?? 502)
  .json(buildErrorBody({ error: MESSAGES[code] ?? 'Mix change failed', code, details }));

/**
 * @param {object} deps each a use case's bound `execute`
 */
export function createMixRouter({ getDeviceMix, applyMixCommand, seedDeviceMix, declareSurface, setContentTrim }) {
  const router = express.Router();

  router.get('/:deviceId/mix', asyncHandler(async (req, res) => {
    const result = await getDeviceMix({ deviceId: req.params.deviceId });
    if (!result.ok) return refuse(res, result.code);
    return res.json(result.view);
  }));

  router.put('/:deviceId/mix', asyncHandler(async (req, res) => {
    const body = isRecord(req.body) ? req.body : {};
    const origin = body.origin ?? 'remote';
    if (!HTTP_ORIGINS.includes(origin)) return refuse(res, 'INVALID_VALUE', [`origin: ${HTTP_ORIGINS.join('|')}`]);
    if (body.revision !== undefined && !(Number.isInteger(body.revision) && body.revision >= 0)) {
      return refuse(res, 'INVALID_VALUE', ['revision: non-negative integer']);
    }
    if (body.commandId !== undefined && !(typeof body.commandId === 'string' && body.commandId && body.commandId.length <= 128)) {
      return refuse(res, 'INVALID_VALUE', ['commandId: string of 1-128 characters']);
    }
    const value = pickMixValue(body);
    const errors = validateMixValue(value);
    if (errors.length) return refuse(res, 'INVALID_VALUE', errors);
    const result = await applyMixCommand({
      deviceId: req.params.deviceId, value, origin,
      ...(body.revision !== undefined ? { revision: body.revision } : {}),
      ...(body.commandId !== undefined ? { commandId: body.commandId } : {}),
    });
    if (!result.ok) return refuse(res, result.code);
    return res.json({ ok: true, appliedAs: result.appliedAs });
  }));

  router.post('/:deviceId/mix/import', asyncHandler(async (req, res) => {
    const body = isRecord(req.body) ? req.body : {};
    const { channels = {}, contentTrims = {}, version, replaces } = body;
    if (!isRecord(channels) || !isRecord(contentTrims)) return refuse(res, 'INVALID_VALUE', ['channels and contentTrims must be objects']);
    if (version !== undefined && !(Number.isInteger(version) && version >= 1)) return refuse(res, 'INVALID_VALUE', ['version: integer >= 1']);
    if (replaces !== undefined) {
      const lists = (o) => isRecord(o) && Object.values(o).every(Array.isArray);
      if (!isRecord(replaces)
        || (replaces.channels !== undefined && !lists(replaces.channels))
        || (replaces.contentTrims !== undefined && !lists(replaces.contentTrims))) {
        return refuse(res, 'INVALID_VALUE', ['replaces: { channels?: {<channel>: [...]}, contentTrims?: {<selector>: [...]} }']);
      }
    }
    const result = await seedDeviceMix({
      deviceId: req.params.deviceId, channels, contentTrims,
      ...(version !== undefined ? { version } : {}),
      ...(replaces !== undefined ? { replaces } : {}),
    });
    if (!result.ok) return refuse(res, result.code);
    return res.json(result);
  }));

  router.put('/:deviceId/mix/surface', asyncHandler(async (req, res) => {
    const body = isRecord(req.body) ? req.body : {};
    if (typeof body.app !== 'string' || !body.app || body.app.length > 80) return refuse(res, 'INVALID_VALUE', ['app: required string']);
    if (!Array.isArray(body.channels) || body.channels.some((c) => typeof c !== 'string')) {
      return refuse(res, 'INVALID_VALUE', ['channels: array of channel ids']);
    }
    const result = await declareSurface({ deviceId: req.params.deviceId, app: body.app, channels: body.channels });
    if (!result.ok) return refuse(res, result.code);
    return res.json(result.view);
  }));

  router.put('/:deviceId/mix/content-trim', asyncHandler(async (req, res) => {
    const body = isRecord(req.body) ? req.body : {};
    const origin = body.origin ?? 'local-touch';
    if (!HTTP_ORIGINS.includes(origin)) return refuse(res, 'INVALID_VALUE', [`origin: ${HTTP_ORIGINS.join('|')}`]);
    if (!isContentTrimValue(body)) return refuse(res, 'INVALID_VALUE', ['selector: string of 1-200 characters; db: finite number']);
    const result = await setContentTrim({ deviceId: req.params.deviceId, selector: body.selector, db: body.db, origin });
    if (!result.ok) return refuse(res, result.code);
    return res.json(result);
  }));

  return router;
}

export default createMixRouter;
