// __backend/src/4_api/routers/play.mjs
import express from 'express';
import { asyncHandler } from '#system/http/middleware/index.mjs';
import { parseActionRouteId } from "#api/v1/utils/actionRouteParser.mjs";
import { splatPath } from '#api/utils/wildcard.mjs';
import { presentPublicResources } from "#api/v1/presenters/publicResourceRefs.mjs";
import { normalizePlaybackQuality } from '#shared/contracts/media/playbackQuality.mjs';

/**
 * Read the opaque client session off the query string.
 *
 * Opaque on purpose: the frontend's scheme for this value has changed before
 * (it is currently `${singlePlayerKey}#${playerInstanceId}`) and nothing here
 * parses or validates its shape. An empty or non-string value reads as null,
 * which means "the caller minted no session" — a distinct fact from "the
 * caller sent one", and the reason Plex sees a random client per request.
 *
 * @param {import('express').Request} req
 * @returns {string|null}
 */
function readSessionParam(req) {
  const raw = req.query?.session;
  return typeof raw === 'string' && raw !== '' ? raw : null;
}

const MAX_SCOPE_PARAM = 200;
const scopeParam = (raw) => (typeof raw === 'string' && raw !== '' && raw.length <= MAX_SCOPE_PARAM ? raw : null);

/**
 * What the client reported about where it plays, for playback risk memory:
 * `?display=` (the screen / device id; else the X-Dayside-Device header the
 * deviceResolver stamped, never its User-Agent fallback) and `?client=` (a
 * browser-family profile string). Optional and never a reason to fail a play:
 * a missing or malformed value reads as null.
 *
 * @param {import('express').Request} req
 * @returns {{display: string|null, client: string|null}}
 */
function readReportedScope(req) {
  const headerDisplay = req.deviceIdSource === 'header' ? scopeParam(req.deviceId) : null;
  return {
    display: scopeParam(req.query?.display) ?? headerDisplay,
    client: scopeParam(req.query?.client),
  };
}

/**
 * Create play API router for retrieving playable media info
 *
 * Endpoints:
 * - GET /api/play/:source/(path) - Get playable item info
 * - GET /api/play/:source/(path)/shuffle - Get random item from container
 * - POST /api/play/log - Log media playback progress
 * - GET /api/play/plex/mpd/:id - Get MPD manifest URL for Plex item
 *
 * @param {Object} config
 * @param {Object} config.recordPlaybackProgress - RecordPlaybackProgress use case
 * @param {Object} config.playbackReadService - Semantic playback read facade
 * @param {Object} [config.logger] - Logger instance
 * @returns {express.Router}
 */
export function createPlayRouter(config) {
  const { recordPlaybackProgress, playbackReadService, logger = console } = config;
  const router = express.Router();

  // ==========================================================================
  // Specific Routes (must come before wildcard route)
  // ==========================================================================

  /**
   * POST /api/play/log - Log media playback progress
   *
   * Updates watch state for an item. Replaces legacy /media/log endpoint.
   *
   * Body:
   * - type: string (e.g., 'plex', 'media')
   * - assetId: string - Item ID
   * - percent: number - Playback percentage (0-100)
   * - seconds: number - Current playhead position
   * - title: string (optional) - Item title
   * - watched_duration: number (optional) - Duration watched this session
   */
  router.post('/log', asyncHandler(async (req, res) => {
    // A piano lesson's good-faith state (a MIDI log, up to 200 notes) is not
    // repeated into the log store on every post; its size stands in for it.
    const gf = req.body?.practice?.goodFaith;
    // Debug: `play.log.updated` is the line per progress beat; this one
    // repeated it with the whole request body (12K lines a week).
    logger.debug?.('play.log.request_received', {
      body: gf ? { ...req.body, practice: { ...req.body.practice, goodFaith: { notes: Array.isArray(gf.notes) ? gf.notes.length : 0 } } } : req.body,
      headers: { 'content-type': req.headers['content-type'] }
    });

    if (config.mediaOwner !== undefined && (!config.mediaOwner || req.householdId !== config.mediaOwner)) return res.sendStatus(403);
    const { type, assetId, percent, seconds } = req.body;

      // Validate required fields
      if (!type || !assetId || percent === undefined) {
        const missing = !type ? 'type' : !assetId ? 'assetId' : 'percent';
        return res.status(400).json({ error: `Missing required field: ${missing}` });
      }

      // The floor filters scrubbing — a few seconds into a long item is not
      // progress worth storing. But it is ABSOLUTE, and therefore unreachable
      // for an item whose whole duration is under ten seconds: such an item
      // could never be recorded, completed, or credited at any point. A
      // near-complete watch is meaningful at any length, so it passes too.
      if (seconds < 10 && !(Number(percent) >= 90)) {
        return res.status(400).json({ error: 'Invalid request: seconds < 10' });
      }

      if (req.screen?.pianoCourse) {
        if (!req.body.userId || type !== 'plex' || typeof assetId !== 'string') return res.sendStatus(403);
        const seat = await req.pianoCourse?.(assetId.startsWith('plex:') ? assetId : 'plex:' + assetId);
        const deviceId = req.mediaRequestDevice?.();
        if (!deviceId || !seat || seat.storageKey !== req.body.userId
            || (req.body.deviceId !== undefined && req.body.deviceId !== deviceId)) return res.sendStatus(403);
        const context = { ...req.body.context, surface: 'piano', initiation: 'app', audience: [seat.storageKey] };
        return res.json(await recordPlaybackProgress.execute({ ...req.body, context, userId: seat.storageKey, deviceId, spotDeviceId: deviceId }));
      }
      if (req.authorizePlayback) {
        const identity = req.authIdentity;
        if (typeof assetId !== 'string' || typeof type !== 'string') return res.sendStatus(400);
        const contentId = assetId.includes(':') ? assetId : type + ':' + assetId;
        const grant = await req.authorizePlayback(contentId, 'progress');
        const deviceId = req.mediaRequestDevice?.();
        if (!deviceId || !identity?.membership?.personId || !grant.ok || grant.ownerId !== req.householdId
            || grant.audience !== identity.membership.personId || identity.householdId !== req.householdId
            || (req.body.deviceId !== undefined && req.body.deviceId !== deviceId)
            || (req.body.userId !== undefined && (!identity.membership.storageKey || req.body.userId !== identity.membership.storageKey))) {
          return res.sendStatus(403);
        }
        // Ordinary playback updates the household playhead and this authenticated browser's spot.
        // The Piano player explicitly requests its separate personal course ledger.
        return res.json(await recordPlaybackProgress.execute({ ...req.body,
          userId: req.body.userId ? identity.membership.storageKey : undefined, deviceId, spotDeviceId: deviceId }));
      }
      if (req.body.userId !== undefined) return res.sendStatus(403);
      const spotDeviceId = (typeof req.body.deviceId === 'string' && req.body.deviceId)
        || (req.deviceIdSource === 'header' ? req.deviceId : null);
      // Session-bound browser spots are reserved even if scoped access is later disabled.
      if ([req.deviceId, spotDeviceId].some(id => typeof id === 'string' && /^browser:[a-f0-9]{32}$/.test(id.trim()))) return res.sendStatus(403);
      res.json(await recordPlaybackProgress.execute({ ...req.body, deviceId: req.deviceId, spotDeviceId }));
  }));

  /**
   * GET /api/play/plex/mpd/:id - Get MPD manifest URL for Plex item
   *
   * Returns redirect to DASH MPD manifest through proxy.
   * Query params:
   * - maxVideoBitrate: number (optional) - Maximum video bitrate
   */
  router.get('/plex/mpd/:id', asyncHandler(async (req, res) => {
    const { id } = req.params;
      const opts = normalizePlaybackQuality(req.query);
      const result = await playbackReadService.getPlexManifest(id, opts);
      if (result.kind === 'unconfigured') {
        return res.status(503).json({ error: 'Plex adapter not configured' });
      }
      if (result.kind === 'unsupported') {
        return res.status(501).json({ error: 'Plex adapter does not support media URL retrieval' });
      }
      if (result.kind === 'not_found') {
        return res.status(404).json({
          error: 'Media URL not found',
          id,
          ...(result.reason ? { reason: result.reason } : {}),
        });
      }
      // Redirect through proxy (replace plex host with proxy path)
      const proxyUrl = result.url.replace(/https?:\/\/[^\/]+/, '/api/v1/proxy/plex');
      res.redirect(proxyUrl);
  }));

  // ==========================================================================
  // Wildcard Routes
  // ==========================================================================

  /**
   * GET /api/play/:source/*
   *
   * Supports three ID formats:
   * - Path segments: /play/plex/12345
   * - Compound ID: /play/plex:12345
   * - Heuristic: /play/12345 (bare digits -> plex)
   */
  router.get('/:source/*splat', asyncHandler(async (req, res) => {
    const { source } = req.params;
      const rawPath = splatPath(req);
      const { compoundId, modifiers } = parseActionRouteId({ source, path: rawPath });

      const result = await playbackReadService.resolve({
        quality: normalizePlaybackQuality(req.query),
        compoundId,
        shuffle: modifiers.shuffle,
        resume: req.query.resume === 'false' ? false : undefined,
        session: readSessionParam(req),
        bookmark: req.query.bookmark === 'true',
        reported: readReportedScope(req),
      });
      if (result.kind === 'unknown_source') {
        logger.warn?.('play.source.unknown', { compoundId, source, rawPath, ip: req.ip });
        return res.status(404).json({ error: `Unknown source: ${source}` });
      }
      if (result.kind === 'item_not_found') {
        logger.warn?.('play.item.not_found', {
          compoundId,
          resolvedSource: result.source,
          resolvedLocalId: result.localId,
          adapterSource: result.adapterSource,
          ip: req.ip
        });
        return res.status(404).json({ error: 'Item not found', source: result.source, localId: result.localId });
      }
      if (result.kind === 'no_playables') return res.status(404).json({ error: 'No playable items found' });
      if (result.kind === 'empty_container') return res.status(404).json({ error: 'No playable items in container' });
      res.json(presentPublicResources(result.body));
  }));

  // GET /:source - handles compound IDs like /play/plex:12345 and heuristics like /play/12345
  // Must come after /:source/* so that slashed paths match first
  router.get('/:source', asyncHandler(async (req, res) => {
    const { source } = req.params;
    const { compoundId, modifiers } = parseActionRouteId({ source, path: '' });

    const result = await playbackReadService.resolve({
      quality: normalizePlaybackQuality(req.query),
      compoundId,
      shuffle: modifiers.shuffle,
      resume: req.query.resume === 'false' ? false : undefined,
      session: readSessionParam(req),
      bookmark: req.query.bookmark === 'true',
      reported: readReportedScope(req),
    });
    if (result.kind === 'unknown_source') {
      return res.status(404).json({ error: `Unknown source: ${source}` });
    }
    if (result.kind === 'item_not_found') {
      return res.status(404).json({ error: 'Item not found', source: result.source, localId: result.localId });
    }
    if (result.kind === 'no_playables') return res.status(404).json({ error: 'No playable items found' });
    if (result.kind === 'empty_container') return res.status(404).json({ error: 'No playable items in container' });
    res.json(presentPublicResources(result.body));
  }));

  return router;
}

export default createPlayRouter;
