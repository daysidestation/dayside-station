/**
 * Media API Router
 *
 * Endpoints:
 * - GET    /config                 — Load media browse config
 * - GET    /queue                  — Load current queue
 * - PUT    /queue                  — Replace entire queue
 * - POST   /queue/items            — Add items to queue
 * - DELETE  /queue/items/:queueId  — Remove item from queue
 * - PATCH  /queue/items/reorder    — Reorder an item
 * - PATCH  /queue/position         — Set playback position
 * - PATCH  /queue/state            — Update shuffle / repeat / volume
 * - DELETE  /queue                 — Clear the queue
 *
 * Household media memory (__docs/reference/media/media-app-technical.md §2.4):
 * - GET    /household/recent       — Played on any screen, newest first
 * - GET    /household/carry-on     — Unfinished + next episodes; nowOn (long audio is
 *                                     Continue listening's rows, the answer below); only
 *                                     plays someone would resume, one per series, ranked
 *                                     (?deviceId= or X-Dayside-Device ranks that screen's spots higher)
 * - GET    /household/continue     — Continue listening (lookup spec §13): long audio heard
 *                                     for ≥ continue.minListenedMin, one row per book
 *                                     or series; {items, reviewCount, minListenedMin}. A row
 *                                     last heard on another device than the asking one
 *                                     (X-Dayside-Device) carries device {id, name, shortName,
 *                                     preposition} and deviceState playing|paused|idle
 * - GET    /household/continue/review — Entries from before listened time was measured,
 *                                     not yet decided
 * - POST   /household/continue/review — Decide {contentId, decision: keep|clear} or
 *                                     {all: true, decision}; answers {decided, decision}
 * - GET    /household/favourites   — Household favourites; ?deviceId= that player's pins instead
 * - POST   /household/favourites   — Add {id, kind?, title?, thumbnail?, type?, deviceId?} (deviceId: a pin)
 * - DELETE /household/favourites   — Remove {id, deviceId?} (body or query)
 * - GET    /household/removed      — Ids removed from the household list
 * - POST   /household/removed      — Remove {id} from the household list
 * - DELETE /household/removed      — Restore {id} (undo)
 * - POST   /household/continue/hide — Hide {contentId} from Continue listening (the
 *                                     removed list: back by itself when played after
 *                                     hiddenAt); answers {contentId, hiddenAt}
 * - DELETE /household/continue/hide/:contentId — Undo of the hide
 * - POST   /household/watched      — Mark {contentId, watched: boolean}
 * - GET    /household/plays        — Play ledger (?deviceId=&from=&to=&limit=)
 * - GET    /household/history      — Plays grouped into named sittings (?days=&limit=)
 *
 * Occasions (job 3; tech doc "Occasions"):
 * - GET    /occasions              — The household's occasions for now, likeliest first, at
 *                                     most six (?deviceId= the asking screen, else the
 *                                     X-Dayside-Device header; ?target= the screen it plays to).
 *                                     Reads the nightly file only; {builtAt, occasions}
 */
import express from 'express';
import { mediaRegistryRoute } from '#shared/contracts/media/registryRoutes.mjs';
import { requireMediaHousehold, mediaMutation } from './mediaAccess.mjs';
import { asyncHandler } from '#system/http/middleware/index.mjs';

// A screen id as the ledger and the screen registry write it (mediaHouse.mjs has the same).
const CARRY_ON_SCREEN_ID = /^(fleet|browser|screen):[A-Za-z0-9._-]{1,96}$/;

class QueueDenied extends Error {}
const queueGuard = req => req.checkQueue ? [req.checkQueue] : [];

function serializeMediaQueue(queue) {
  return {
    position: queue.position,
    shuffle: queue.shuffle,
    repeat: queue.repeat,
    volume: queue.volume,
    items: queue.items.map((item) => ({ ...item })),
    shuffleOrder: [...queue.shuffleOrder],
  };
}

/**
 * Factory function that returns an Express Router for media queue endpoints.
 *
 * @param {Object} config
 * @param {Object} config.mediaQueueService - MediaQueueService instance
 * @param {Object} config.mediaSurfaceConfig - Semantic browse config service
 * @param {Function} config.contentIdResolver - Resolves content IDs (reserved for future use)
 * @param {Object} config.mediaQueueEvents
 * @param {Object} config.logger - Structured logger
 * @returns {express.Router}
 */
export function createMediaRouter(config) {
  const {
    mediaQueueService,
    mediaSurfaceConfig,
    contentIdResolver,
    mediaQueueEvents,
    createMediaQueue,
    householdMediaMemory = null,
    occasions = null,
    logger = console,
  } = config;
  if (typeof createMediaQueue !== 'function') throw new Error('createMediaRouter requires createMediaQueue');

  const router = express.Router();

  router.use(requireMediaHousehold);
  router.use(async (req, res, next) => {
    // The ledger and progress files in this runtime belong to its configured media owner.
    const registryAction = mediaRegistryRoute(req.method, req.path);
    if (config.mediaOwner !== undefined && req.householdId !== config.mediaOwner
        && (!registryAction || !req.authorizePlayback)) return res.sendStatus(403);
    if (!req.authorizePlayback) return next();
    res.set('Cache-Control', 'private, no-store');
    const queue = /^\/queue(?:\/|$)/i.test(req.path);
    const operation = queue ? 'queue' : ['GET', 'HEAD'].includes(req.method) ? 'history' : 'progress';
    const grant = await req.authorizePlayback(req.path, operation, registryAction);
    if (!grant.ok || !grant.ownerId || grant.ownerId !== req.householdId) return res.sendStatus(403);
    req.playbackOwner = grant.ownerId;
    if (queue) {
      // A write to the shared queue casts to the household regardless of
      // caller-supplied provenance. Check the resulting snapshot before save.
      const operation = ['PUT', 'POST'].includes(req.method) && !/\/advance\/?$/i.test(req.path) ? 'cast' : 'resume';
      req.checkQueue = async snapshot => {
        for (const item of snapshot.items) {
          if (!(await req.authorizePlayback(item?.contentId, operation)).ok) throw new QueueDenied();
        }
      };
    }
    return next();
  });

  // ── Internal helpers ───────────────────────────────────────────

  /**
   * Broadcast a queue mutation to all connected clients.
   * @param {MediaQueue} queue
   * @param {string} [mutationId]
   */
  function broadcast(queue, mutationId) {
    mediaQueueEvents.changed(serializeMediaQueue(queue), mutationId);
  }

  /**
   * Returns true if value is a non-negative integer (0, 1, 2, ...).
   * Rejects floats, negatives, strings, null, undefined.
   */
  function isNonNegativeInt(value) {
    return Number.isInteger(value) && value >= 0;
  }

  /**
   * Returns true if value is an integer (includes negatives, for step).
   */
  function isInt(value) {
    return Number.isInteger(value);
  }

  // ── 0. GET /config ────────────────────────────────────────────

  router.get('/config', asyncHandler(async (req, res) => {
    const hid = req.householdId;
    // The media config retirement SWAPS what the key `media` means: today it is
    // the SURFACE (browse/searchScopes, at media/config.yml) and `media-app` is
    // the DOMAIN (plex.host, at config/media-app.yml); after the data move the
    // surface lives at media/app.yml (= `media-app`) and `media` is the domain.
    // Both files are valid YAML objects, so reading the wrong one throws
    // NOTHING — it just yields `undefined` for every key and this endpoint
    // serves empty arrays. Read whichever entry actually carries the surface so
    // the endpoint is correct on both sides of the move; Phase E drops the
    // legacy half with the other fallbacks.
    res.json(mediaSurfaceConfig.get(hid));
  }));

  // ── 1. GET /queue ──────────────────────────────────────────────

  router.get('/queue', asyncHandler(async (req, res) => {
    const hid = req.householdId;
    const queue = await mediaQueueService.load(hid);
    await req.checkQueue?.(queue);
    res.json(serializeMediaQueue(queue));
  }));

  // ── 2. PUT /queue ──────────────────────────────────────────────

  router.put('/queue', asyncHandler(async (req, res) => {
    const hid = req.householdId;
    const { items, position, shuffle, repeat, volume, mutationId } = req.body;
    const queue = createMediaQueue({ items, position, shuffle, repeat, volume });
    await mediaQueueService.replace(queue, hid, ...queueGuard(req));
    broadcast(queue, mutationId);
    res.json(serializeMediaQueue(queue));
  }));

  // ── 3. POST /queue/items ───────────────────────────────────────

  router.post('/queue/items', asyncHandler(async (req, res) => {
    const hid = req.householdId;
    const { items, placement, mutationId } = req.body;

    if (!Array.isArray(items)) {
      return res.status(400).json({ error: 'items must be an array' });
    }

    const added = await mediaQueueService.addItems(items, placement || 'end', hid, ...queueGuard(req));
    const queue = await mediaQueueService.load(hid);
    await req.checkQueue?.(queue);
    broadcast(queue, mutationId);
    res.json({ added, queue: serializeMediaQueue(queue) });
  }));

  // ── 4. DELETE /queue/items/:queueId ────────────────────────────

  router.delete('/queue/items/:queueId', asyncHandler(async (req, res) => {
    const hid = req.householdId;
    const { queueId } = req.params;
    const mutationId = req.body?.mutationId || req.query.mutationId;
    const queue = await mediaQueueService.removeItem(queueId, hid, ...queueGuard(req));
    broadcast(queue, mutationId);
    res.json(serializeMediaQueue(queue));
  }));

  // ── 5. PATCH /queue/items/reorder ──────────────────────────────

  router.patch('/queue/items/reorder', asyncHandler(async (req, res) => {
    const hid = req.householdId;
    const { queueId, toIndex, mutationId } = req.body;
    const queue = await mediaQueueService.reorder(queueId, toIndex, hid, ...queueGuard(req));
    broadcast(queue, mutationId);
    res.json(serializeMediaQueue(queue));
  }));

  // ── 6. POST /queue/advance ─────────────────────────────────────
  // Delegates to MediaQueue.advance() — honours repeat, shuffle, and step direction.
  // Use this instead of PATCH /queue/position for end-of-track and manual skip.

  router.post('/queue/advance', asyncHandler(async (req, res) => {
    const hid = req.householdId;
    const { step = 1, auto = false, mutationId } = req.body;

    if (!isInt(step)) {
      return res.status(400).json({ error: 'step must be an integer' });
    }

    const queue = await mediaQueueService.advance(step, { auto }, hid, ...queueGuard(req));
    broadcast(queue, mutationId);
    res.json(serializeMediaQueue(queue));
  }));

  // ── 7. PATCH /queue/position ───────────────────────────────────
  // Direct position setter — use only for jump-to-index (tapping a queue item).
  // For next/prev/auto-advance use POST /queue/advance.

  router.patch('/queue/position', asyncHandler(async (req, res) => {
    const hid = req.householdId;
    const { position, mutationId } = req.body;

    if (!isNonNegativeInt(position)) {
      return res.status(400).json({ error: 'position must be a non-negative integer' });
    }

    const queue = await mediaQueueService.setPosition(position, hid, ...queueGuard(req));
    broadcast(queue, mutationId);
    res.json(serializeMediaQueue(queue));
  }));

  // ── 7. PATCH /queue/state ──────────────────────────────────────

  router.patch('/queue/state', asyncHandler(async (req, res) => {
    const hid = req.householdId;
    const { shuffle, repeat, volume, mutationId } = req.body;

    // Only include defined fields in the state object
    const state = {};
    if (shuffle !== undefined) state.shuffle = shuffle;
    if (repeat !== undefined) state.repeat = repeat;
    if (volume !== undefined) state.volume = volume;

    const queue = await mediaQueueService.updateState(state, hid, ...queueGuard(req));
    broadcast(queue, mutationId);
    res.json(serializeMediaQueue(queue));
  }));

  // ── 8. DELETE /queue ───────────────────────────────────────────

  router.delete('/queue', asyncHandler(async (req, res) => {
    const hid = req.householdId;
    const mutationId = req.body?.mutationId || req.query.mutationId;
    const queue = await mediaQueueService.clear(hid, ...queueGuard(req));
    broadcast(queue, mutationId);
    res.json(serializeMediaQueue(queue));
  }));

  // ── Household media memory ─────────────────────────────────────
  // Ids travel in the body or query, never the path: content ids carry ':'
  // and often '/' (files:clips/pullup).

  const manageHousehold = mediaMutation('media.household.manage', 'household');

  function requireHouseholdMemory(res) {
    if (householdMediaMemory) return true;
    res.status(501).json({ error: 'Household media memory not configured' });
    return false;
  }

  function idFrom(req, field = 'id') {
    const raw = req.body?.[field] ?? req.query?.[field];
    return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
  }

  // ── Occasions (job 3) ──────────────────────────────────────────
  router.get('/occasions', asyncHandler(async (req, res) => {
    if (!occasions) return res.status(501).json({ error: 'Occasions not configured' });
    const named = (field) => (typeof req.query[field] === 'string' && req.query[field].trim() ? req.query[field].trim() : null);
    for (const field of ['deviceId', 'target']) {
      if (named(field) && !CARRY_ON_SCREEN_ID.test(named(field))) {
        return res.status(400).json({ error: `${field} must be a screen id (fleet:|browser:|screen:)`, code: 'INVALID_SCREEN_ID' });
      }
    }
    const header = String(req.get('X-Dayside-Device') ?? '').trim();
    const deviceId = named('deviceId') ?? (CARRY_ON_SCREEN_ID.test(header) ? header : null);
    res.vary('X-Dayside-Device');
    res.json(await occasions.list({ householdId: req.householdId, deviceId, target: named('target') }));
  }));

  router.get('/household/recent', asyncHandler(async (req, res) => {
    if (!requireHouseholdMemory(res)) return;
    res.json(await householdMediaMemory.recent({ householdId: req.householdId, limit: req.query.limit }));
  }));

  router.get('/household/carry-on', asyncHandler(async (req, res) => {
    if (!requireHouseholdMemory(res)) return;
    // The asking screen (its own spots rank a little higher): ?deviceId=, else the
    // X-Dayside-Device header every site request carries, the id suggestions use.
    // A named id that is not a screen id is refused; a header one (an ephemeral
    // tab) is ignored.
    const named = typeof req.query.deviceId === 'string' && req.query.deviceId.trim() ? req.query.deviceId.trim() : null;
    if (named && !CARRY_ON_SCREEN_ID.test(named)) {
      return res.status(400).json({ error: 'deviceId must be a screen id (fleet:|browser:|screen:)', code: 'INVALID_SCREEN_ID' });
    }
    const header = String(req.get('X-Dayside-Device') ?? '').trim();
    const deviceId = named ?? (CARRY_ON_SCREEN_ID.test(header) ? header : null);
    // The answer depends on the asking screen's header, so a cache must key on it.
    res.vary('X-Dayside-Device');
    res.json(await householdMediaMemory.carryOn({ householdId: req.householdId, limit: req.query.limit, deviceId }));
  }));

  router.get('/household/continue', asyncHandler(async (req, res) => {
    if (!requireHouseholdMemory(res)) return;
    // The asking device (X-Dayside-Device): a row last heard on it names no device.
    const header = String(req.get('X-Dayside-Device') ?? '').trim();
    const deviceId = CARRY_ON_SCREEN_ID.test(header) ? header : null;
    res.vary('X-Dayside-Device');
    res.json(await householdMediaMemory.continueListening({ householdId: req.householdId, limit: req.query.limit, deviceId }));
  }));

  router.get('/household/continue/review', asyncHandler(async (req, res) => {
    if (!requireHouseholdMemory(res)) return;
    res.json(await householdMediaMemory.continueReview({ householdId: req.householdId }));
  }));

  router.post('/household/continue/review', manageHousehold, asyncHandler(async (req, res) => {
    if (!requireHouseholdMemory(res)) return;
    const { decision, all } = req.body || {};
    if (decision !== 'keep' && decision !== 'clear') return res.status(400).json({ error: 'decision must be keep or clear' });
    const contentId = idFrom(req, 'contentId');
    if (all !== true && !contentId) return res.status(400).json({ error: 'contentId (or all: true) is required' });
    if (all === true && decision !== 'clear') return res.status(400).json({ error: 'all applies to clear only' });
    const result = await householdMediaMemory.decideContinueReview({
      householdId: req.householdId, contentId, all: all === true, decision,
    });
    logger.info?.('media.continue.review', { decision, all: all === true, count: result.decided.length, householdId: req.householdId ?? null });
    res.json(result);
  }));

  router.get('/household/history', asyncHandler(async (req, res) => {
    if (!requireHouseholdMemory(res)) return;
    res.json(await householdMediaMemory.history({ householdId: req.householdId, days: req.query.days, limit: req.query.limit }));
  }));

  router.get('/household/plays', asyncHandler(async (req, res) => {
    if (!requireHouseholdMemory(res)) return;
    const { deviceId, from, to, limit } = req.query;
    for (const [name, value] of [['from', from], ['to', to]]) {
      if (value !== undefined && !Number.isFinite(Date.parse(value))) {
        return res.status(400).json({ error: `${name} must be an ISO-8601 timestamp` });
      }
    }
    res.json(await householdMediaMemory.plays({
      householdId: req.householdId,
      deviceId: typeof deviceId === 'string' && deviceId ? deviceId : null,
      from: from || null,
      to: to || null,
      limit,
    }));
  }));

  router.get('/household/favourites', asyncHandler(async (req, res) => {
    if (!requireHouseholdMemory(res)) return;
    const device = typeof req.query.deviceId === 'string' && req.query.deviceId ? req.query.deviceId : null;
    res.json(await householdMediaMemory.listFavourites(req.householdId, { device }));
  }));

  router.post('/household/favourites', manageHousehold, asyncHandler(async (req, res) => {
    if (!requireHouseholdMemory(res)) return;
    const id = idFrom(req);
    if (!id) return res.status(400).json({ error: 'id is required' });
    const { kind, title, thumbnail, type, deviceId } = req.body || {};
    res.json(await householdMediaMemory.addFavourite(req.householdId, { id, kind, title, thumbnail, type, device: deviceId }));
  }));

  router.delete('/household/favourites', manageHousehold, asyncHandler(async (req, res) => {
    if (!requireHouseholdMemory(res)) return;
    const id = idFrom(req);
    if (!id) return res.status(400).json({ error: 'id is required' });
    const deviceId = req.body?.deviceId ?? req.query.deviceId;
    res.json(await householdMediaMemory.removeFavourite(req.householdId, id, typeof deviceId === 'string' && deviceId ? deviceId : null));
  }));

  router.get('/household/removed', asyncHandler(async (req, res) => {
    if (!requireHouseholdMemory(res)) return;
    res.json(await householdMediaMemory.listRemoved(req.householdId));
  }));

  router.post('/household/removed', manageHousehold, asyncHandler(async (req, res) => {
    if (!requireHouseholdMemory(res)) return;
    const id = idFrom(req);
    if (!id) return res.status(400).json({ error: 'id is required' });
    res.json(await householdMediaMemory.removeFromList(req.householdId, id));
  }));

  router.delete('/household/removed', manageHousehold, asyncHandler(async (req, res) => {
    if (!requireHouseholdMemory(res)) return;
    const id = idFrom(req);
    if (!id) return res.status(400).json({ error: 'id is required' });
    res.json(await householdMediaMemory.restoreToList(req.householdId, id));
  }));

  // Continue listening's hide (the phone, lookup spec §10). One truth with the web's
  // "Remove": the household's removed list, so carry-on and recent leave the item out on
  // every device until it is played again after the hide.
  router.post('/household/continue/hide', manageHousehold, asyncHandler(async (req, res) => {
    if (!requireHouseholdMemory(res)) return;
    const contentId = idFrom(req, 'contentId');
    if (!contentId) return res.status(400).json({ error: 'contentId is required' });
    const { removedAt } = await householdMediaMemory.removeFromList(req.householdId, contentId);
    logger.info?.('media.continue.hide', { contentId, householdId: req.householdId ?? null });
    res.json({ contentId, hiddenAt: removedAt });
  }));

  router.delete('/household/continue/hide/:contentId', manageHousehold, asyncHandler(async (req, res) => {
    if (!requireHouseholdMemory(res)) return;
    const contentId = String(req.params.contentId || '').trim();
    if (!contentId) return res.status(400).json({ error: 'contentId is required' });
    const { restored } = await householdMediaMemory.restoreToList(req.householdId, contentId);
    logger.info?.('media.continue.unhide', { contentId, restored, householdId: req.householdId ?? null });
    res.json({ contentId, restored });
  }));

  router.post('/household/watched', manageHousehold, asyncHandler(async (req, res) => {
    if (!requireHouseholdMemory(res)) return;
    const contentId = idFrom(req, 'contentId');
    const { watched } = req.body || {};
    if (!contentId) return res.status(400).json({ error: 'contentId is required' });
    if (typeof watched !== 'boolean') return res.status(400).json({ error: 'watched must be a boolean' });
    if (householdMediaMemory.canMarkWatched === false) {
      return res.status(501).json({ error: 'Watched marks not configured' });
    }
    res.json(await householdMediaMemory.markWatched(contentId, watched));
  }));

  router.use((error, req, res, next) => {
    if (error instanceof QueueDenied) return res.sendStatus(403);
    return next(error);
  });
  return router;
}

export default createMediaRouter;
