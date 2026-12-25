/**
 * Location HTTP API, mounted at /api/v1/location. Receives wired use cases
 * from the capability's composition; imports none.
 *
 * Every answer carries `Cache-Control: private, no-store`. Errors are
 * `{ok: false, error, message, retryAfterSeconds?}`; a 503 also sets `Retry-After`.
 *
 * Reference: __docs/reference/integrations/location.md
 *
 * @module location/api/locationRouter
 */
import { recordEmbeddedAuthority } from '#system/http/embeddedAuthority.mjs';
import express from 'express';
import { asyncHandler } from '#system/http/middleware/index.mjs';

const BEARER = /^Bearer\s+(\S+)$/i;

function bearerToken(req) {
  const header = req.get?.('authorization') ?? req.headers?.authorization;
  return typeof header === 'string' ? BEARER.exec(header.trim())?.[1] ?? null : null;
}

function queryUser(req) {
  const user = req.query?.user;
  return typeof user === 'string' && user ? user : null;
}

function fail(res, status, error, message, extra = {}) {
  if (extra.retryAfterSeconds) res.set('Retry-After', String(extra.retryAfterSeconds));
  return res.status(status).json({ ok: false, error, message, ...extra });
}

const PLACE_EDITOR_ROLES = new Set(['admin', 'parent', 'sysadmin']);
const MAX_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

const isPhoneRequest = (req) => Boolean(req.get?.('x-dayside-device')?.startsWith('fleet:') || bearerToken(req));
const browserUser = (req) => (typeof req.user?.sub === 'string' && req.user.sub ? req.user.sub : null);
const canEditPlaces = (req) => (req.roles ?? req.user?.roles ?? []).some((role) => PLACE_EDITOR_ROLES.has(role));

function isoParam(value) {
  if (typeof value !== 'string' || !value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

const INVALID_MESSAGES = {
  invalid_name: 'name must be 1-100 characters',
  invalid_kind: 'kind must be home, school, work, gym, shop or other',
  invalid_coordinates: 'lat and lng must be a real position',
  invalid_radius: 'radiusM must be 50-2000',
  invalid_geofence: 'geofence must be true or false',
  invalid_users: 'users must be a list of usernames',
  home_kind_fixed: 'home stays kind home',
};

const DEVICE_MESSAGES = {
  device_token_invalid: 'This phone must send its own device token',
  device_lost: 'This device was marked lost',
  device_not_allowed: 'This device may not send location for this user',
};

/**
 * @param {Object} deps
 * @param {{execute: Function}} deps.authorizeDevice - AuthorizeLocationDevice
 * @param {{execute: Function}} deps.ingestPoints - IngestPoints
 * @param {{execute: Function}} [deps.readTimeline] - ReadTimeline
 * @param {{list: Function, create: Function, update: Function, remove: Function}} [deps.managePlaces] - ManagePlaces
 */
export function createLocationRouter({ authorizeDevice, ingestPoints, readTimeline = null, managePlaces = null }) {
  if (!authorizeDevice || !ingestPoints) throw new TypeError('createLocationRouter requires authorizeDevice and ingestPoints');
  const router = express.Router();

  router.use((req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });

  /** A phone's device credential, checked before the body is looked at. */
  function phoneCaller(req, res) {
    const verdict = authorizeDevice.execute({
      device: req.get?.('x-dayside-device') ?? null, token: bearerToken(req), user: queryUser(req),
    });
    if (verdict.ok) return verdict;
    fail(res, verdict.status, verdict.error, DEVICE_MESSAGES[verdict.error] ?? 'Refused', { reason: verdict.reason, ...(verdict.error === 'device_lost' && { code: 'device_lost' }) });
    return null;
  }

  /**
   * POST /points?user=<u> (phone only): one batch of positions and geofence events.
   * 200 stored or duplicate; 400/413 a broken batch; 422 some points refused (the
   * rest stored); 401/403 the device; 503 the store or ledger, try again later.
   */
  router.post('/points', asyncHandler(async (req, res) => {
    const caller = phoneCaller(req, res);
    if (!caller) return undefined;
    const outcome = await ingestPoints.execute({ user: caller.user, body: req.body });
    switch (outcome.kind) {
      case 'invalid':
        return fail(res, outcome.error === 'too_large' ? 413 : 400, outcome.error, outcome.message, { rejected: [] });
      case 'duplicate':
        return res.status(200).json({ ok: true, batchId: outcome.batchId, duplicate: true });
      case 'stored':
        if (outcome.rejected.length) {
          return fail(res, 422, 'invalid_batch', 'Some points were refused; the rest were stored', {
            batchId: outcome.batchId, stored: true, store: outcome.store, rejected: outcome.rejected,
          });
        }
        return res.status(200).json({ ok: true, batchId: outcome.batchId, stored: true, duplicate: false, store: outcome.store });
      case 'store_unconfigured':
        return fail(res, 503, 'store_unconfigured', 'The location store is not set up for this user yet', { retryAfterSeconds: outcome.retryAfterSeconds });
      case 'store_unavailable':
        return fail(res, 503, 'store_unavailable', 'The location store is not answering', { retryAfterSeconds: outcome.retryAfterSeconds });
      case 'ledger_unavailable':
        return fail(res, 503, 'ledger_unavailable', 'The ingest ledger could not be read or written', { retryAfterSeconds: outcome.retryAfterSeconds });
      default:
        return fail(res, 503, 'store_unavailable', 'Unexpected ingest outcome', { retryAfterSeconds: 60 });
    }
  }));

  /**
   * Who may read `user`'s own location: the phone bound to them, or the user
   * signed in. Answers the user, or null after sending 401/403.
   */
  function ownerCaller(req, res, user) {
    if (isPhoneRequest(req)) {
      const verdict = authorizeDevice.execute({
        device: req.get?.('x-dayside-device') ?? null, token: bearerToken(req), user,
      });
      if (verdict.ok) return verdict.user;
      fail(res, verdict.status, verdict.error, DEVICE_MESSAGES[verdict.error] ?? 'Refused', { reason: verdict.reason, ...(verdict.error === 'device_lost' && { code: 'device_lost' }) });
      return null;
    }
    const signedIn = browserUser(req);
    if (!signedIn) { fail(res, 401, 'sign_in_required', 'Sign in to view location history'); return null; }
    if (signedIn !== user) { fail(res, 403, 'not_your_location', 'Location history is private'); return null; }
    return signedIn;
  }

  /**
   * GET /:user/timeline?from=<iso>&to=<iso>&routes=1: stays (with household
   * place ids) and, with routes=1, the trail. Window at most 7 days.
   */
  if (readTimeline) {
    router.get('/:user/timeline', asyncHandler(async (req, res) => {
      const user = ownerCaller(req, res, req.params.user);
      if (!user) return undefined;
      const from = isoParam(req.query.from);
      const to = isoParam(req.query.to);
      if (!from || !to || to <= from) return fail(res, 400, 'invalid_window', 'from and to must be ISO instants, from before to');
      if (Date.parse(to) - Date.parse(from) > MAX_WINDOW_MS) return fail(res, 400, 'invalid_window', 'The window is at most 7 days');
      const result = await readTimeline.execute({ user, from, to, includeTrail: req.query.routes === '1' || req.query.routes === 'true' });
      if (result.kind === 'unconfigured') return fail(res, 503, 'store_unconfigured', 'The location store is not set up for this user yet', { retryAfterSeconds: 3600 });
      if (result.kind !== 'ok') return fail(res, 503, 'store_unavailable', 'The location store is not answering', { retryAfterSeconds: 60 });
      return res.json({ user, from, to, stays: result.stays, trail: result.trail, checkins: [] });
    }));
  }

  if (managePlaces) {
    /**
     * GET /places: every place for a signed-in user; for a phone (?user=), the
     * places it should watch (theirs, with a geofence). ETag is the list revision.
     */
    router.get('/places', asyncHandler(async (req, res) => {
      let forUser = null;
      if (isPhoneRequest(req)) {
        const caller = phoneCaller(req, res);
        if (!caller) return undefined;
        forUser = caller.user;
      } else if (!browserUser(req)) {
        return fail(res, 401, 'sign_in_required', 'Sign in to see places');
      }
      const { places, revision } = managePlaces.list({ forUser });
      const etag = `"places-${revision}"`;
      res.set('ETag', etag);
      if (req.get?.('if-none-match') === etag) return res.status(304).end();
      return res.json({ places, etag });
    }));

    /** Place edits: a signed-in admin or parent. */
    function editorCaller(req, res) {
      if (!browserUser(req)) { fail(res, 401, 'sign_in_required', 'Sign in to edit places'); return false; }
      if (!canEditPlaces(req)) { fail(res, 403, 'not_allowed', 'Only a parent or an admin edits places'); return false; }
      return true;
    }

    const invalid = (res, outcome) => fail(res, 400, 'invalid_place', INVALID_MESSAGES[outcome.reason] ?? 'Invalid place', { field: outcome.field });

    router.post('/places', asyncHandler(async (req, res) => {
      if (!editorCaller(req, res)) return undefined;
      const outcome = managePlaces.create(req.body ?? {});
      if (outcome.kind === 'invalid') return invalid(res, outcome);
      if (outcome.kind === 'conflict') return fail(res, 409, 'place_exists', 'There is already a home place');
      return res.status(201).json({ place: outcome.place });
    }));

    router.put('/places/:id', asyncHandler(async (req, res) => {
      if (!editorCaller(req, res)) return undefined;
      const outcome = managePlaces.update(req.params.id, req.body ?? {});
      if (outcome.kind === 'invalid') return invalid(res, outcome);
      if (outcome.kind === 'not_found') return fail(res, 404, 'place_not_found', 'No such place');
      return res.json({ place: outcome.place });
    }));

    router.delete('/places/:id', asyncHandler(async (req, res) => {
      if (!editorCaller(req, res)) return undefined;
      const outcome = managePlaces.remove(req.params.id);
      if (outcome.kind === 'protected') return fail(res, 409, 'home_protected', 'The home place cannot be deleted');
      if (outcome.kind === 'not_found') return fail(res, 404, 'place_not_found', 'No such place');
      return res.status(204).end();
    }));
  }

  recordEmbeddedAuthority(router, 'location', [
    'post /points',
    'get /:user/timeline',
    'get /places',
  ]);
  return router;
}

export default createLocationRouter;
