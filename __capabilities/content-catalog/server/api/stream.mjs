/**
 * GET /api/v1/stream/:contentId — the neutral stream request (spec S1).
 *
 * "This item, at this quality, with this stream session": the one place a player asks for
 * a stream, for a first play, a person's pick, an automatic step or a released session.
 * It answers a redirect to the stream the item's source minted, or the manifest itself when
 * the source minted a document (YouTube's one-rung DASH manifest).
 *
 * Shares /api/v1/stream with the singalong, readalong and ambient routes, so it answers
 * only a first segment shaped like a content id (`source:...`) and passes anything else on.
 *
 * Query: quality (auto | audio | a ladder id), rate, start (seconds), session (the client's
 * opaque id), streamSession (the stream session to name), the web ladder's caps
 * (maxResolution, maxVideoBitrate, transcode, adaptive) and the track choice
 * (audioStreamID, subtitleStreamID).
 *
 * POST /api/v1/stream/release { streamSessionId, contentId? } — the player left an item, so
 * its stream session is released (spec S4); a later fetch for it answers 410.
 */
import express from 'express';
import { asyncHandler } from '#system/http/middleware/index.mjs';
import { splatPath } from '#api/utils/wildcard.mjs';
import { parseStreamParams } from '#shared/contracts/media/playerFeatures.mjs';

const CONTENT_ID_HEAD = /^[a-z][a-z0-9-]*:/;
const CAP_KEYS = ['maxResolution', 'maxVideoResolution', 'maxVideoBitrate', 'transcode', 'adaptive'];

const one = (value) => (typeof value === 'string' && value !== '' ? value : undefined);

function contentIdOf(req) {
  const rest = splatPath(req);
  return rest ? `${req.params.contentId}/${rest}` : req.params.contentId;
}

/**
 * @param {object} deps
 * @param {{ execute: Function }} deps.mintPlaybackStream
 * @param {{ execute: Function }} [deps.releaseStreamSession] - mounts POST /release
 * @param {object} [deps.logger]
 */
export function createNeutralStreamRouter({ mintPlaybackStream, releaseStreamSession, logger = console } = {}) {
  if (typeof mintPlaybackStream?.execute !== 'function') throw new Error('createNeutralStreamRouter requires mintPlaybackStream');
  const router = express.Router();

  if (releaseStreamSession) router.post('/release', express.json(), asyncHandler(async (req, res) => {
    try {
      const result = await releaseStreamSession.execute({
        streamSessionId: req.body?.streamSessionId,
        contentId: req.body?.contentId,
      });
      return res.json(result);
    } catch (error) {
      if (error?.name === 'ValidationError') {
        return res.status(400).json({ error: error.message, field: error.field ?? null });
      }
      throw error;
    }
  }));

  router.get('/:contentId{/*splat}', asyncHandler(async (req, res, next) => {
    if (!CONTENT_ID_HEAD.test(req.params.contentId)) return next();
    const contentId = contentIdOf(req);
    if (contentId.startsWith('starter:')) res.set('Cache-Control', 'no-store');
    const q = req.query;
    const caps = Object.fromEntries(CAP_KEYS.filter((key) => one(q[key]) !== undefined).map((key) => [key, q[key]]));
    const tracks = parseStreamParams(q);
    let result;
    try {
      result = await mintPlaybackStream.execute({
        contentId,
        quality: one(q.quality),
        playbackRate: one(q.rate),
        startSec: one(q.start),
        session: one(q.session),
        streamSessionId: one(q.streamSession),
        transport: one(q.transport),
        ...(Object.keys(caps).length ? { caps } : {}),
        ...(tracks ? { tracks } : {}),
      });
    } catch (error) {
      if (error?.name === 'ValidationError') {
        return res.status(400).json({ error: error.message, field: error.field ?? null });
      }
      throw error;
    }
    if (result.kind === 'found') {
      if (result.streamSessionId) res.set('X-Stream-Session', result.streamSessionId);
      if (result.deliveredQuality) res.set('X-Delivered-Quality', result.deliveredQuality);
      // A source may answer the stream's manifest itself (YouTube's one-rung DASH manifest):
      // it is minted per request, so it is never cached.
      if (result.document && typeof result.document.body === 'string') {
        res.set('Cache-Control', 'no-store');
        res.type(result.document.contentType || 'application/octet-stream');
        return res.send(result.document.body);
      }
      return res.redirect(result.url);
    }
    // A failure reaching the source is not "this item does not exist": say try again,
    // so a downloader or player retries rather than marking the item gone.
    if (result.kind === 'transient') {
      res.set('Retry-After', '10');
      return res.status(503).json({ error: 'Media server did not answer', contentId, reason: 'transient', retryable: true });
    }
    // A released stream session is gone (spec S4): the player asks with a fresh one.
    if (result.kind === 'released') {
      res.set('Cache-Control', 'no-store');
      return res.status(410).json({ error: 'Stream session released', contentId, reason: 'stream-session-released' });
    }
    if (result.kind === 'unsupported') {
      logger.info?.('playback.stream.unsupported', { contentId });
      return res.status(404).json({ error: 'This item cannot be streamed on request', contentId, reason: 'unsupported' });
    }
    return res.status(404).json({ error: 'Could not generate stream URL', contentId, reason: result.reason ?? null });
  }));

  return router;
}

export default createNeutralStreamRouter;
