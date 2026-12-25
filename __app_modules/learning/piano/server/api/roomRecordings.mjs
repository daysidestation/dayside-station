import express from 'express';
import { asyncHandler } from '#system/http/middleware/index.mjs';
import { sendLocalFileResource } from '#system/http/streamFile.mjs';
import { ROOM_RECORDING_ID } from '../application/RoomRecordings.mjs';

const PARENT_ROLES = new Set(['sysadmin', 'admin', 'owner', 'parent']);
const REASONS = new Set(['stopped', 'time_limit', 'storage_low', 'microphone_lost', 'interrupted']);
const whole = (value, max) => Number.isInteger(value) && value >= 0 && value <= max;

/**
 * Room recordings (mounted at /api/v1/piano/room-recordings). The tablet's app sends pieces
 * and the finish; the page lists, plays and names them. Deleting one takes a parent who is
 * signed in: the shared tablet signs nobody in, so it cannot.
 */
export function createRoomRecordingsRouter({ roomRecordings, sendFileResource = sendLocalFileResource }) {
  const router = express.Router();
  router.use((_req, res, next) => (roomRecordings ? next() : res.status(503).json({ error: 'Room recordings are not set up' })));
  router.param('id', (_req, res, next, id) => (ROOM_RECORDING_ID.test(id) ? next() : res.status(400).json({ error: 'Invalid recording id' })));
  const absent = (res) => res.status(404).json({ error: 'Recording not found' });

  router.get('/', asyncHandler(async (_req, res) => res.json({ recordings: await roomRecordings.list() })));

  // A minute of sound is about 1.2 MB.
  router.post('/:id/pieces/:number', express.raw({ type: 'audio/aac', limit: '8mb' }), asyncHandler(async (req, res) => {
    const number = /^\d{1,5}$/.test(req.params.number) ? Number(req.params.number) : null;
    const sha256 = req.get('x-dayside-sha256');
    if (number === null || !/^[0-9a-f]{64}$/.test(sha256 ?? '')) return res.status(400).json({ error: 'A piece number and its SHA-256 are required' });
    if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Empty audio body' });
    const result = await roomRecordings.savePiece(req.params.id, number, req.body, sha256);
    if (result === 'damaged') return res.status(422).json({ error: 'The piece arrived damaged' });
    return res.json({ ok: true });
  }));

  router.post('/:id/finish', asyncHandler(async (req, res) => {
    const { startedAt, endedAt, pieces, durationMs, reason } = req.body ?? {};
    if (!whole(startedAt, 1e14) || !whole(endedAt, 1e14) || !whole(durationMs, 1e9) || !whole(pieces, 99999) || !pieces || !REASONS.has(reason)) {
      return res.status(400).json({ error: 'startedAt, endedAt, pieces, durationMs and reason are required' });
    }
    const result = await roomRecordings.finish(req.params.id, { startedAt, endedAt, pieces, durationMs, reason });
    return result.ok ? res.json({ ok: true }) : res.status(409).json({ error: 'Pieces are missing', missing: result.missing });
  }));

  router.get('/:id/audio', asyncHandler(async (req, res) => {
    const resource = await roomRecordings.audio(req.params.id);
    if (!resource) return absent(res);
    res.set('Cache-Control', 'private, no-store');
    return sendFileResource(req, res, resource);
  }));

  router.patch('/:id', asyncHandler(async (req, res) => {
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    if (!title || title.length > 120) return res.status(400).json({ error: 'A title of 1 to 120 characters is required' });
    return (await roomRecordings.rename(req.params.id, title)) ? res.json({ ok: true, id: req.params.id, title }) : absent(res);
  }));

  router.delete('/:id', asyncHandler(async (req, res) => {
    // req.roles also holds what the home network gives everyone, so only the person's own count.
    if (!req.user?.sub) return res.status(401).json({ error: 'Sign in to delete a recording' });
    if (!(req.user.roles ?? []).some((role) => PARENT_ROLES.has(role))) return res.status(403).json({ error: 'Only a parent can delete a recording' });
    return (await roomRecordings.remove(req.params.id, req.user.sub)) ? res.json({ ok: true, id: req.params.id }) : absent(res);
  }));

  return router;
}
