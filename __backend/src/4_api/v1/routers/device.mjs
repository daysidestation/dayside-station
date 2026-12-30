import { accessErrorStatus } from '#api/utils/accessErrorStatus.mjs';
import { currentSharedScreen, currentStationRequest } from '#api/middleware/screenIdentityResolver.mjs';
import { recordEmbeddedAuthority } from '#system/http/embeddedAuthority.mjs';
import { registerHttpSelectors } from '#system/http/inspectableRouterMount.mjs';
import { sendInternalError } from '#api/utils/internalError.mjs';
import express from 'express';
import { sha256Text } from '#system/utils/sha256.mjs';
import { asyncHandler } from '#system/http/middleware/index.mjs';
import { buildErrorBody, ERROR_CODES } from '#shared-contracts/media/errors.mjs';
import { validateHandoffCommandAck, validateHandoffParams } from '#shared-contracts/media/handoff.mjs';
import { validateSessionSnapshot } from '#shared-contracts/media/shapes.mjs';
import { buildCommandEnvelope, validateCommandEnvelope } from '#shared-contracts/media/envelopes.mjs';
import { isPictureView } from '#shared-contracts/media/picture.mjs';
import { TRANSPORT_ACTIONS, QUEUE_OPS, REPEAT_MODES, INPUT_ACTIONS, INPUT_DIRECTIONS, isTransportAction, isPlaybackRate, isKeepMusicParam, isQueueOp, isRepeatMode, isInputAction, isInputDirection, FIT_MODES, isFitMode, TRANSPORT_OVERRIDES, isDisplayPage, parseDisplayRange } from '#shared-contracts/media/commands.mjs';
import { END_OF_QUEUE_MODES, isEndOfQueueMode, validateSessionActionParams } from '#shared-contracts/media/sessionControls.mjs';
import { normalizePlaybackQuality, normalizePlaybackQualityChange } from '#shared-contracts/media/playbackQuality.mjs';
import { pickMoveParams } from '#shared-contracts/media/move.mjs';
import { READING_CHOICES, validateReadingParams } from '#shared-contracts/media/reading.mjs';
import { validateMixValue, pickMixValue, MIX_REFUSAL_HTTP_STATUS } from '#shared-contracts/audio-mix/mixCommand.mjs';

const nonEmpty = value => typeof value === 'string' && value.length > 0;
// The fields of a checked reading command, and nothing else the body carried.
const readingParams = ({ action, to, page, direction, zoom, x, y }) => ({
  action,
  ...(READING_CHOICES[action] ? { to } : {}),
  ...(action === 'goTo' ? { page } : {}),
  ...(action === 'view' ? { page, zoom, x, y } : {}),
  ...(action === 'pan' ? { direction } : {}),
});
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
// A remote needs queue identities and display fields. Repeating the renderer’s
// surround configuration per track can exceed the Android HTTP reader's 4 MiB cap.
function remoteSession(snapshot) {
  const strip = item => {
    if (!isRecord(item) || !('surround' in item)) return item;
    const { surround, ...rest } = item;
    return rest;
  };
  if (!snapshot) return snapshot;
  const view = { ...snapshot };
  if (view.currentItem) view.currentItem = strip(view.currentItem);
  if (Array.isArray(view.queue?.items)) {
    view.queue = { ...view.queue, items: view.queue.items.map(strip) };
  }
  return view;
}

const HANDOFF_TERMINAL_PHASES = new Set(['captured', 'started', 'stopped', 'cancelled', 'failed']);
// A caller that writes `load?tv?play=663034` (a second `?` where `&` or the
// path belonged) sends the key `tv?play`. Left alone the screen read it as an
// unknown source and played a watchlist instead (2026-11-30, Living Room Timer
// Christmas Music). The part after the last `?` is the real key; the prefix is dropped.
const repairMalformedKeys = (query = {}) => {
  const fixed = {};
  for (const [key, value] of Object.entries(query)) {
    const real = key.includes('?') ? key.slice(key.lastIndexOf('?') + 1) : key;
    if (real && !(real in fixed)) fixed[real] = value;
  }
  return fixed;
};
const parseLoadQuery = (rawQuery = {}) => {
  const query = repairMalformedKeys(rawQuery);
  const content = { ...query, ...normalizePlaybackQuality(query) };
  delete content.maxVideoResolution;
  if (content.volume != null) {
    const value = Number(content.volume);
    content.volume = Number.isFinite(value) ? value : content.volume;
  }
  // Keep the legacy `shuffle` query value intact for the receiving player,
  // while translating its HTTP spelling into the application command needed
  // by pre-warming.
  if (content.shuffle !== undefined) content.prewarmShuffle = content.shuffle === '1' || content.shuffle === 'true';
  return content;
};
// Where a document opens (`page=125`) and the article within it (`range=125-128`), as numbers in `query`.
// Returns what is wrong with them, or null. A bad value is refused, never replaced by a default.
const readDisplayPlace = (query) => {
  if (query.page === undefined && query.range === undefined) return null;
  if (!nonEmpty(query.display)) return 'page and range need a display to open';
  if (query.page !== undefined) {
    const page = /^\d+$/.test(query.page) ? Number(query.page) : null;
    if (typeof query.page !== 'string' || !isDisplayPage(page)) return 'page must be a positive whole number';
    query.page = page;
  }
  if (query.range !== undefined) {
    const range = parseDisplayRange(query.range);
    if (!range) return 'range must be the first and last page, such as 125-128';
    query.range = range;
  }
  return null;
};
const parseRequestedMinutes = value => Number(value) > 0 ? Number(value) : undefined;
/** The id a browser acting as a screen is addressed by (frontend/src/lib/deviceIdentity.js). */
const BROWSER_SCREEN_ID = /^browser:[A-Za-z0-9_-]{4,64}$/;
/** A device marked lost hears `device_lost` on its own right token; the app wipes itself on it. */
function refuseToken(res, reason) {
  if (reason === 'device_lost') return res.status(403).json({ code: 'device_lost' });
  return res.status(401).json(buildErrorBody({ error: 'This device must send its token', code: 'UNAUTHORIZED', details: [reason] }));
}

/**
 * The phone's own requests (poll, ack, keep report) must carry its token. 401 names the
 * reason (never the token). A device the inbox does not serve: 404 first.
 */
function inboxAuthorized(phoneInbox, req, res) {
  const verdict = phoneInbox.authorize(req.params.deviceId, req.get?.('authorization') ?? req.headers?.authorization);
  if (verdict.ok && !(req.verifyWorkload && verdict.unauthenticated)) return true;
  refuseToken(res, verdict.reason);
  return false;
}
const notFound = res => res.status(404).json(buildErrorBody({ error: 'Device not found', code: ERROR_CODES.DEVICE_NOT_FOUND }));

/**
 * Who issued a session command (RQ-STEER-21, RQ-HOUSE-07). An explicit body
 * `origin` wins; otherwise a request that named itself with the fleet device
 * header is attributed to that device. Returns `{ origin }` or `{ error }`.
 * Validation reuses the envelope contract so the router and the screen agree.
 */
function commandOrigin(req) {
  const body = req.body || {};
  // A fleet device that names itself in the header IS the caller; a body
  // cannot claim to be another device. It may still supply a display name.
  if (req.deviceIdSource === 'header' && /^fleet:/.test(req.deviceId || '')) {
    const name = typeof body.origin?.name === 'string' && body.origin.name.length > 0 && body.origin.name.length <= 80
      ? body.origin.name : undefined;
    return { origin: { kind: 'device', id: req.deviceId, ...(name ? { name } : {}) } };
  }
  if (body.origin !== undefined) {
    const checked = validateCommandEnvelope(buildCommandEnvelope({
      targetDevice: 'origin-check', commandId: 'origin-check', command: 'system', params: { action: 'wake' }, origin: body.origin,
    }));
    if (!checked.valid) return { error: checked.errors[0] };
    return { origin: body.origin };
  }
  if (req.deviceIdSource === 'header' && nonEmpty(req.deviceId)) {
    return { origin: { kind: 'device', id: req.deviceId } };
  }
  return { origin: undefined };
}

const badRequest = (res, error, code = 'VALIDATION') => res.status(400).json(buildErrorBody({ error, code }));

function mapCommand(result, res) {
  if (result?.ok === true) return res.status(200).json(result);
  const code = result?.code;
  const error = result?.error || 'Command failed';
  if (code === 'INVALID_ENVELOPE') return res.status(400).json(buildErrorBody({ error, code }));
  if (code === ERROR_CODES.DEVICE_NOT_FOUND) return res.status(404).json(buildErrorBody({ error, code }));
  if (code === ERROR_CODES.DEVICE_OFFLINE) {
    const body = buildErrorBody({ error, code });
    if (result.lastKnown !== undefined) body.lastKnown = result.lastKnown;
    return res.status(409).json(body);
  }
  // Online, but no command handler is mounted to hear it: answered at once instead of after the ack timeout.
  if (code === ERROR_CODES.NO_RECEIVER) return res.status(409).json(buildErrorBody({ error, code }));
  if (code === ERROR_CODES.IDEMPOTENCY_CONFLICT) return res.status(409).json(buildErrorBody({ error, code }));
  // The device cannot do this at all (a playback-hub speaker asked to shuffle,
  // change speed, take a D-pad press, …): retrying will not help.
  // The activity ended, or changed, between the station's look and the screen's.
  if (code === 'ACTIVITY_ENDED' || code === 'CONTROL_UNAVAILABLE') return res.status(409).json(buildErrorBody({ error, code }));
  if (code === 'UNSUPPORTED') return res.status(422).json(buildErrorBody({ error, code }));
  return res.status(502).json(buildErrorBody({ error, code }));
}

function mapHandoffCommand(result, command, deviceId, res) {
  if (result?.handoff === undefined) {
    if (result?.ok === true) {
      return res.status(502).json(buildErrorBody({ error: 'Handoff result missing typed handoff evidence', code: 'INVALID_HANDOFF_RESULT' }));
    }
    return mapCommand(result, res);
  }
  const validation = validateHandoffCommandAck(command, result, { target: { kind: 'device', id: deviceId } });
  if (!validation.valid) {
    return res.status(502).json(buildErrorBody({ error: validation.errors[0] || 'Handoff result is not terminal', code: 'INVALID_HANDOFF_RESULT' }));
  }
  if (result.handoff.phase === 'starting') return res.status(202).json(result);
  if (!HANDOFF_TERMINAL_PHASES.has(result.handoff.phase)) {
    return res.status(502).json(buildErrorBody({ error: 'Handoff result is not terminal', code: 'INVALID_HANDOFF_RESULT' }));
  }
  return res.status(200).json(result);
}

function requireSessions(service, res) {
  if (service.configured()) return true;
  res.status(501).json(buildErrorBody({ error: 'Session control not configured' }));
  return false;
}

const nfcDispatch = new WeakMap();
export function bindNfcDispatch(req, dispatch) {
  nfcDispatch.set(req, dispatch);
}

function nfcTokenVerdict(req, phoneInbox, deviceId, checkToken) {
  if (!nfcDispatch.has(req) || !checkToken) {
    return phoneInbox.authorize(deviceId, req.get?.('authorization') ?? req.headers?.authorization);
  }
  const token = /^Bearer\s+(\S+)$/i.exec(req.get('authorization')?.trim() ?? '')?.[1];
  if (!token) return { ok: false, reason: 'no_token' };
  try {
    const verdict = checkToken(deviceId, token);
    return verdict === true ? { ok: true } : { ok: false, reason: typeof verdict === 'string' ? verdict : 'wrong_token' };
  } catch {
    return { ok: false, reason: 'check_failed' };
  }
}

function nfcAuthorization(req, phoneInbox, deviceId, checkToken) {
  const dispatch = nfcDispatch.get(req);
  if (!dispatch) return {};
  return { authorize: ({ ownerKey, current, operationId }, effect) => dispatch({ deviceId, ownerKey, operationId,
    current: () => {
      const verdict = nfcTokenVerdict(req, phoneInbox, deviceId, checkToken);
      return phoneInbox.serves(deviceId) && verdict.ok && !verdict.unauthenticated && current();
    },
  }, effect) };
}

const meetingAccess = new WeakMap();
export function bindMeetingAccess(req, access) { meetingAccess.set(req, access); }

const parseMeeting = express.json({ limit: '4kb', inflate: false });
const invalidMeeting = res => res.status(400).json({ status: 'invalid' });
// Before the general parsers and request logging. Body-parser exceptions may
// themselves contain invitation data and must not reach error reporters.
export function meetingBody(req, res, next) {
  if (!/^\/api\/v1\/device\/[^/]+\/meetings\/zoom\/?$/i.test(req.path)) return next();
  res.set('Cache-Control', 'private, no-store');
  if (req.originalUrl.includes('?')) return invalidMeeting(res);
  if (req.method !== 'POST') {
    return req.headers['transfer-encoding'] || Number(req.headers['content-length']) > 0 ? invalidMeeting(res) : next();
  }
  if (!req.is('application/json')) return invalidMeeting(res);
  return parseMeeting(req, res, error => error ? invalidMeeting(res) : next());
}

/** A load that was refused: by what the screen takes, or because this game may not be opened there. */
const LOAD_REFUSALS = new Map([
  ['UNSUPPORTED', 422], [ERROR_CODES.CONTENT_NOT_FOUND, 422], ['PLAYER_UNKNOWN', 400], ['BAD_START', 400],
  ['PLAYER_NOT_YOURS', 403], ['GAME_OWNED', 403], ['PLAY_TIME_NEEDED', 403], ['NOT_ELIGIBLE', 403],
  ['OUTSIDE_SCHEDULE', 403], ['SCHEDULE_UNREADABLE', 403], ['KIOSK_TARGET_NOT_AUTHORIZED', 403],
]);

const meetingStatuses = new Map([
  ['launched', 200], ['invalid', 400], ['forbidden', 403], ['busy', 409], ['conflict', 409],
  ['not_installed', 422], ['not_allowed', 422], ['refused', 422], ['unavailable', 503], ['unconfirmed', 504],
]);

function meetingHandler(meetings) {
  return async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const access = meetingAccess.get(req);
    if (!access) return res.status(403).json({ status: 'forbidden' });
    const { deviceId } = req.params;
    const { body } = req;
    if (req.originalUrl.includes('?') || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(deviceId)) return invalidMeeting(res);
    if (req.method === 'POST' && (!req.is('application/json') || !isRecord(body)
        || Object.keys(body).length !== 2 || typeof body.url !== 'string' || typeof body.dispatchId !== 'string'
        || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(body.dispatchId)
        || Buffer.byteLength(JSON.stringify(body)) > 4096)) return invalidMeeting(res);
    if (!meetings) return res.status(503).json({ status: 'unavailable' });
    const authorize = () => access.authorize(meetings.phone);
    try {
      if (!await authorize()) return res.status(403).json({ status: 'forbidden' });
      const capability = meetings.capability(deviceId);
      if (!capability) return res.status(422).json({ status: 'unsupported' });
      if (req.method !== 'POST') return res.json({ available: true, wakeable: capability.wakeable === true });
      const { dispatchId, url } = body;
      const result = await meetings.join({ deviceId, url, dispatchId, principalId: access.principalId, authorize });
      const status = meetingStatuses.has(result?.status) ? result.status : 'unconfirmed';
      const receipt = { status, dispatchId };
      if (status === 'launched') receipt.observedInFront = result.observedInFront === true || null;
      if (status === 'unconfirmed' && ['timeout', 'not_observed'].includes(result?.reason)) receipt.reason = result.reason;
      return res.status(meetingStatuses.get(status)).json(receipt);
    } catch {
      return res.status(503).json({ status: 'unavailable' });
    }
  };
}

export function createDeviceRouter({ meetings, activityService, logger = console, fleetService, presenceService, sessionService, screenService,
  dispatchService, recoveryService, kioskFrictionTracker, excursionGuard, startStatusService, prepareService,
  phoneInbox = null, phoneNfcTaps = null, phoneNfcAdmin = null, phoneNfcTokenCheck = null,
  tabletEscape = null, approverUnlocks = null,
  phoneOtpEnrollment = null, otpRegistry = null, otpTlsProxyIp = null, ambienceRuntime = null,
  // The audio mix capability (createAudioMixModule): its /:deviceId/mix routes,
  // and the direct write a phone's mix command falls back to when the screen is offline.
  audioMix = null, screenPairs = null, deviceScreens = null, screenGrants, pagesScreen,
  // (req) => the member who asks, on a device of their own (createSenderOf); null when nobody is known.
  senderOf = () => null } = {}) {
  const router = express.Router();
  router.get('/:deviceId/meetings/zoom', meetingHandler(meetings));
  router.post('/:deviceId/meetings/zoom', meetingHandler(meetings));

  // Never dispatch a station id through broad fleet routes (including /config).
  router.use(asyncHandler(async (req, res, next) => {
    if (!req.screen?.pianoDevice) return next();
    const id = req.screen.id;
    const action = req.path === '/' + id ? 'device.read'
      : req.path === '/' + id + '/screen/override' && req.method === 'GET' ? 'device.control.read' : 'device.control.write';
    if (!await currentStationRequest(req, action)) return res.sendStatus(403);
    if (req.path === '/' + id) {
      const result = await fleetService.state(id);
      if (result.kind === 'not_found') return notFound(res);
      const value = result.state?.content?.screenOn;
      return res.json({ content: { screenOn: typeof value === 'boolean' ? value : null } });
    }
    if (req.path === '/' + id + '/screen/override') {
      if (req.method === 'DELETE') {
        await screenService.clearOverride(id);
        return res.json({ ok: true });
      }
      const { override } = await screenService.override(id);
      return res.json({ override: override ? { state: override.state } : null });
    }
    const state = req.path === '/' + id + '/screen/on' ? 'on' : 'off';
    if (req.path !== '/' + id + '/screen/' + state) return res.sendStatus(403);
    const result = await screenService.setScreen(id, state);
    if (result.kind === 'not_found') return notFound(res);
    return res.json({ ok: result.result?.ok === true });
  }));

  // An ad-hoc screen is a browser (`browser:<token>`, /screen/adhoc): its commands and
  // session go through the same routes as a configured screen's. Only the token shape a
  // browser mints is accepted, so no route can be pointed at an arbitrary id.
  router.param('deviceId', (req, res, next, id) => {
    if (typeof id === 'string' && id.startsWith('browser:') && !BROWSER_SCREEN_ID.test(id)) {
      return res.status(400).json(buildErrorBody({ error: 'Invalid browser screen id' }));
    }
    // A further screen of a device is no device to anybody but its own page, which signs in and reports under that id.
    // What it plays and is told to play is the device's, also when the page itself asks.
    const itself = /\/(pair(\/grant)?|activities)$/.test(req.path)
      || (!/^\/[^/]+\/(session|load)(\/|$)/.test(req.path) && (req.screen?.id === id || req.deviceId === 'fleet:' + id));
    if (!itself) req.params.deviceId = deviceScreens?.deviceOf(id) ?? id;
    return next();
  });

  // Only the installed access dispatcher can supply activityAccess. The
  // legacy socket identifies browsers by self-assertion, so subscriptions
  // wait on this same authenticated read and renew authorization at send.
  const readActivities = asyncHandler(async (req,res) => {
    res.set('Cache-Control','private, no-store');
    const {version,view='summary',revision,cursor,since} = req.query;
    const canonical = id => activityService?.canonicalId?.(id) ?? id;
    const id = req.params.deviceId && canonical(req.params.deviceId);
    const decimal = v => typeof v === 'string' && /^(0|[1-9]\d*)$/.test(v) && Number.isSafeInteger(Number(v));
    if (version !== '1' || !['summary','detail','extended'].includes(view)
      || (revision !== undefined && !decimal(revision))
      || (cursor !== undefined && (!decimal(cursor) || revision === undefined || view === 'summary'))
      || (since !== undefined && (!decimal(since) || revision !== undefined || view !== 'summary'))
      || (!id && (view !== 'summary' || revision !== undefined || since !== undefined))) return res.sendStatus(400);
    if (!activityService || !req.activityAccess) return res.sendStatus(403);
    try {
      let principal = await req.activityAccess(id);
      if (!principal?.canView) return res.sendStatus(req.activityAccess.refusal?.(id) ?? 403);
      if (!id) {
        const devices = [];
        for (const deviceId of activityService.knownDeviceIds()) {
          const reader = await req.activityAccess(deviceId);
          if (!reader?.canView) continue;
          if (canonical(deviceId) !== deviceId) return res.sendStatus(403);
          if (reader.policyRevision !== principal.policyRevision) return res.sendStatus(403);
          const page = activityService.summary(deviceId,reader);
          if (typeof page.status === 'number') return res.sendStatus(page.status);
          devices.push(page);
        }
        // Discard partial results if a previously authorized device has
        // been revoked or any decision belongs to another policy revision.
        for (const {deviceId} of devices) {
          const fresh = await req.activityAccess(deviceId);
          if (!fresh?.canView || fresh.policyRevision !== principal.policyRevision) return res.sendStatus(403);
        }
        const fleet = await req.activityAccess();
        if (!fleet?.canView || fleet.policyRevision !== principal.policyRevision) return res.sendStatus(403);
        return res.json({devices});
      }
      if (since !== undefined && activityService.revision(id) === Number(since)) {
        await new Promise(resolve => {
          const cancel = activityService.subscribe(changed => { if (changed === (deviceScreens?.deviceOf(id) ?? id)) finish(); });
          const timer = setTimeout(finish,5000);
          res.once('close',finish);
          function finish() {
            clearTimeout(timer);
            cancel();
            res.off('close',finish);
            resolve();
          }
        });
        if (res.destroyed) return;
        principal = await req.activityAccess(id);
        if (!principal?.canView) return res.sendStatus(403);
      }
      if (canonical(req.params.deviceId) !== id) return res.sendStatus(403);
      if (revision !== undefined && activityService.revision(id) !== Number(revision)) return res.sendStatus(409);
      const page = view === 'summary' ? activityService.summary(id,principal)
        : view === 'extended' ? activityService.extended(id,principal,cursor)
        : activityService.page(id,principal,view,cursor);
      if (revision !== undefined && page.revision !== undefined && page.revision !== Number(revision)) return res.sendStatus(409);
      if (typeof page.status === 'number') return res.sendStatus(page.status);
      return res.json(page);
    } catch {
      logger.warn?.('device-activity.read-failed',{view});
      return res.sendStatus(403);
    }
  });
  router.get('/activities',readActivities);
  router.get('/:deviceId/activities',readActivities);

  let generation = 0;
  router.post('/:deviceId/activities',asyncHandler(async (req,res) => {
    res.set('Cache-Control','private, no-store');
    const {deviceId} = req.params;
    const {protocol,action,slot,instanceId,lease,revision,report} = req.body ?? {};
    if (req.query.version !== '1' || protocol !== 'device-activities.v1') return res.sendStatus(400);
    let sender;
    try { sender = await req.activityAccess?.(deviceId); } catch { return res.sendStatus(403); }
    if (!activityService || (activityService.canonicalId?.(deviceId) ?? deviceId) !== deviceId
        || sender?.deviceId !== deviceId || !sender.connectionId) return res.sendStatus(req.activityAccess?.refusal?.(deviceId) ?? 403);
    const {connectionId} = sender;
    try {
      if (action === 'open') {
        if (!['browser','native','native-ui'].includes(slot) || !nonEmpty(instanceId) || instanceId.length > 128) return res.sendStatus(400);
        const token = activityService.open({deviceId:deviceScreens?.addressOf(deviceId) ?? deviceId,connectionId,slot,instanceId,generation:++generation});
        return res.json({lease:token,serverTime:Date.now()});
      }
      if (!activityService.owns(lease,connectionId)) return res.status(403).json({code:'ACTIVITY_LEASE_LOST'});
      if (action === 'close') {
        activityService.close(lease);
        return res.sendStatus(204);
      }
      if (action !== 'replace' || report?.mode !== 'full') return res.sendStatus(400);
      const snapshot = activityService.replace(lease,revision,report);
      return res.json({revision:snapshot.revision,serverTime:Date.now()});
    } catch (error) {
      logger.warn?.('device-activity.report-rejected',{deviceId,action,reason:error.message});
      return res.status(409).json({serverTime:Date.now()});
    }
  }));

  // GET/PUT /:deviceId/mix, POST /:deviceId/mix/import, PUT /:deviceId/mix/surface.
  if (audioMix?.router) router.use(audioMix.router);

  router.post('/:deviceId/ambience', asyncHandler(async (req, res) => {
    const body = req.body ?? {};
    if (!isRecord(body) || Object.keys(body).some(key => !['tier', 'source'].includes(key))
      || (body.tier !== undefined && !['art', 'active', 'showtime'].includes(body.tier))
      || (body.source !== undefined && !['api', 'schedule'].includes(body.source))) {
      return badRequest(res, 'Invalid ambience request');
    }
    if (!ambienceRuntime || !await ambienceRuntime.configured(req.params.deviceId)) return notFound(res);
    const result = await ambienceRuntime.service.start({ deviceId: req.params.deviceId, tier: body.tier ?? 'art', source: body.source ?? 'api' });
    return res.status(result.status === 'failed' ? 502 : 200).json(result);
  }));
  router.get('/:deviceId/ambience', asyncHandler(async (req, res) => {
    if (!ambienceRuntime || !await ambienceRuntime.configured(req.params.deviceId)) return notFound(res);
    return res.json(ambienceRuntime.status());
  }));

  // The devices playing now (a count for the phone's Devices tab), from the session cache.
  // Before '/:deviceId': "playing" is not a device id.
  router.get('/playing', (req, res) => {
    if (!requireSessions(sessionService, res)) return;
    const devices = sessionService.playing();
    return res.json({ ok: true, count: devices.length, devices });
  });

  router.get('/config', (req, res) => res.json(fleetService.configuration(req.query.householdId)));

  /**
   * A device with no socket (`content_control.provider: phone-inbox`, the phone app)
   * long-polls for its commands. `wait` seconds (default 25, at most 30): 200
   * {commands:[CommandEnvelope]} as soon as any are queued (they are handed over once),
   * 204 when none came. Each poll keeps the device online in the fleet and the Play-on
   * picker; an optional `state` (idle|playing|paused) with `contentId` and `title`
   * reports what it plays. A poll whose caller left before the answer puts its commands
   * back. Any other device: 404. The poll must carry `Authorization: Bearer <device
   * token>` (401 otherwise) and names its install: `installId` (8–64 of [A-Za-z0-9_-],
   * new on each install) and `model`; it only ever receives its own install's commands.
   */
  router.get('/:deviceId/commands', asyncHandler(async (req, res) => {
    const { deviceId } = req.params;
    if (!phoneInbox?.serves(deviceId)) return notFound(res);
    if (!inboxAuthorized(phoneInbox, req, res)) return undefined;
    const installId = typeof req.query.installId === 'string' ? req.query.installId : null;
    if (installId !== null && !phoneInbox.constructor.installIdOf?.(installId)) return badRequest(res, 'installId must be 8-64 of A-Z a-z 0-9 _ -');
    const model = typeof req.query.model === 'string' ? req.query.model.slice(0, 80) : null;
    const waitRaw = req.query.wait === undefined ? 25 : Number(req.query.wait);
    const wait = Number.isFinite(waitRaw) ? Math.max(0, Math.min(30, waitRaw)) : 25;
    const state = typeof req.query.state === 'string' ? req.query.state : null;
    if (state === 'idle' || state === 'playing' || state === 'paused') {
      phoneInbox.report(deviceId, {
        contentId: state === 'idle' ? null : (typeof req.query.contentId === 'string' ? req.query.contentId : null),
        title: typeof req.query.title === 'string' ? req.query.title : undefined,
        playing: state === 'playing',
        paused: state === 'paused',
      }, { reason: 'heartbeat' });
    }
    let gone = false;
    req.on('close', () => { if (!res.writableEnded) gone = true; });
    // background=1: the phone's app is closed and its job checks in; it is not listening.
    const background = req.query.background === '1';
    const commands = await phoneInbox.poll(deviceId, wait, { installId, model, background });
    if (gone || (req.verifyWorkload && !inboxAuthorized(phoneInbox, req, res))) {
      phoneInbox.putBack(deviceId, commands);
      return undefined;
    }
    if (!commands.length) return res.status(204).end();
    return res.json({ commands });
  }));

  /**
   * The inbox device answered a command: {commandId, ok, error?, appliedAs?, state?}
   * where state is {contentId, title?, playing?}. Published as the device's
   * device-ack (what a dispatch waits for) and, with a state, its device-state, so a
   * Play-on row reads "playing". 204. Any other device: 404.
   */
  router.post('/:deviceId/ack', (req, res) => {
    const { deviceId } = req.params;
    if (!phoneInbox?.serves(deviceId)) return notFound(res);
    if (!inboxAuthorized(phoneInbox, req, res)) return undefined;
    const body = isRecord(req.body) ? req.body : {};
    if (!nonEmpty(body.commandId) || body.commandId.length > 200) return badRequest(res, 'commandId is required');
    if (typeof body.ok !== 'boolean') return badRequest(res, 'ok must be true or false');
    if (body.state !== undefined && !isRecord(body.state)) return badRequest(res, 'state must be an object');
    phoneInbox.ack(deviceId, {
      commandId: body.commandId,
      ok: body.ok,
      error: typeof body.error === 'string' ? body.error : undefined,
      appliedAs: typeof body.appliedAs === 'string' ? body.appliedAs : undefined,
      state: body.state,
    });
    return res.status(204).end();
  });

  function hasPrivateTls(req) {
    // Only trust a pinned terminator that replaces the forwarded protocol.
    const peer = req.socket.remoteAddress?.replace(/^::ffff:/, '');
    return req.socket.encrypted === true || (otpTlsProxyIp && peer === otpTlsProxyIp
      && req.get('x-forwarded-proto') === 'https');
  }

  router.post('/:deviceId/tablet-escape', async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const refuse = status => res.status(status).json({ ok: false, code: 'REFUSED' });
    try {
      const { deviceId } = req.params;
      const { householdId } = req;
      if (!hasPrivateTls(req) || req.get('origin') !== undefined || req.originalUrl.includes('?')
        || req.screen || req.authIdentity?.session) return refuse(403);
      const credential = /^Bearer (\S+)$/.exec(req.get('authorization') || '')?.[1];
      if (!credential || !householdId || req.get('x-dayside-device') !== 'fleet:' + deviceId) return refuse(401);
      const dispatch = nfcDispatch.get(req);
      if (!otpRegistry || !dispatch) return refuse(503);
      const principal = await otpRegistry.verify({ credential, usage: 'tablet-escape', originHouseholdId: householdId });
      if (!principal) return refuse(401);
      if (principal.kind !== 'device' || principal.id !== deviceId || principal.householdId !== householdId
        || !principal.grants?.some(g => g.effect === 'allow' && g.action === 'tablet.escape.request'
          && g.scope === 'resource' && g.resource?.type === 'device' && g.resource.id === deviceId)) return refuse(403);
      if (!req.is('application/json') || !req.body || Array.isArray(req.body)) return refuse(400);
      const { op, ...input } = req.body;
      const field = op === 'code' ? 'code' : op === 'ask' ? 'approverId'
        : ['take', 'cancel'].includes(op) ? 'requestId' : null;
      if (field ? Object.keys(input).length !== 1 || typeof input[field] !== 'string'
        || !input[field].trim() || (field === 'code' && !/^[0-9]{6}$/.test(input.code))
        : op !== 'parents' || Object.keys(input).length) return refuse(400);
      const service = op === 'code' ? approverUnlocks : tabletEscape;
      const method = op === 'code' ? 'verifyEscape' : op === 'parents' ? 'parentsFor' : op;
      if (!service?.[method]) return refuse(503);
      const result = await dispatch({ deviceId, principal }, () => service[method](householdId, { deviceId, ...input }));
      if (op === 'code' && result.reason === 'unavailable') return res.status(503).json(result);
      return res.json(result);
    } catch (error) {
      if (error.accessDecision?.effect === 'deny') return refuse(403);
      if (['NO_PHONE', 'JUST_ASKED', 'ALREADY_OPEN', 'PHONE_UNAVAILABLE'].includes(error.code)) {
        return res.status(error.status).json({ ok: false, code: error.code });
      }
      return refuse(503);
    }
  });

  router.post('/:deviceId/otp/enroll', async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const refuse = status => res.status(status).json({ ok: false, code: 'REFUSED' });
    try {
      const { deviceId } = req.params;
      if (!hasPrivateTls(req) || req.get('origin') || Object.keys(req.query).length || !req.is('application/json')
        || !otpRegistry || !nfcDispatch.has(req) || !phoneOtpEnrollment || !phoneNfcTokenCheck) return refuse(403);
      if (req.get('x-dayside-device') !== 'fleet:' + deviceId || !phoneInbox?.serves(deviceId)
        || !nfcTokenVerdict(req, phoneInbox, deviceId, phoneNfcTokenCheck).ok
        || !await verifiedPhone(otpRegistry, req)) return refuse(401);
      const answer = await phoneOtpEnrollment.handle({
        ...nfcAuthorization(req, phoneInbox, deviceId, phoneNfcTokenCheck), deviceId, body: req.body,
      });
      // Avoid Express response ETags for the one-shot payload.
      return res.status(answer.status).type('application/json').end(JSON.stringify(answer.body));
    } catch {
      if (!res.headersSent) return refuse(503);
      res.end();
    }
  });

  /**
   * A sticker tapped with the phone (__docs/reference/trigger/schema.md "Phone
   * stickers"): {tapId, uid, lockState, at?, proof?}. The tap fires as the device's
   * owner, never a user the body names. Needs the device's own token: unlike the
   * inbox's polls, a tap with none is refused, since it acts on the house.
   *   200 {ok, status, label?, response}   triggered, unknown, CONDITION_NOT_MET, ...
   *   428 {ok: false, code: CONFIRMATION_REQUIRED, challenge}   sign it and tap again
   *   401 {code: UNAUTHORIZED} the token; {ok: false, code: <device trust code>} the proof
   *   400 a malformed tap; 404 a device the inbox does not serve; 503 not wired
   */
  router.post('/:deviceId/nfc/taps', asyncHandler(async (req, res) => {
    const { deviceId } = req.params;
    if (!phoneInbox?.serves(deviceId)) return notFound(res);
    const verdict = nfcTokenVerdict(req, phoneInbox, deviceId, phoneNfcTokenCheck);
    if (!verdict.ok || verdict.unauthenticated) {
      return refuseToken(res, verdict.reason ?? 'no_token');
    }
    if (typeof phoneNfcTaps?.handleTap !== 'function') {
      return res.status(503).json(buildErrorBody({ error: 'Sticker taps are not available yet', code: 'NOT_READY' }));
    }
    const body = isRecord(req.body) ? req.body : {};
    let out;
    try {
      if (body.op !== undefined || body.revision !== undefined) return badRequest(res,'Use the NFC admin route');
      out = await phoneNfcTaps.handleTap({
        ...nfcAuthorization(req, phoneInbox, deviceId, phoneNfcTokenCheck),
        edit:body.edit, runRevision:body.runRevision,
        deviceId, uid: body.uid, tapId: body.tapId, lockState: body.lockState, proof: body.proof ?? null,
      });
    } catch (error) {
      const status = accessErrorStatus(error);
      if (!status && !error.accessDecision) throw error;
      return res.sendStatus(status ?? 503);
    }
    if (out.status === 'NOT_ADMIN') return res.status(403).json(out);
    if (out.status === 'STALE_REVISION') return res.status(409).json({...out,refreshRequired:true});
    if (out.status === 'BAD_REQUEST') return badRequest(res, out.message || 'Malformed tap');
    if (out.status === 'CONFIRMATION_REQUIRED') return res.status(428).json(out);
    if (out.status === 'PROOF_REFUSED') return res.status(401).json(out);
    return res.status(200).json(out);
  }));

  /**
   * Authenticated inventory, inspection, and revision-checked changes.
   * Legacy media writes retain their original request and outcome format.
   * Only a device with `nfc_admin: true` in devices.yml; the actor is the device's owner.
   *   200 {status: mapped|removed|UNLOCK_REQUIRED|UNKNOWN_TAG|STICKER_TAG|FAILED, admin?, response?}
   *   428 {status: CONFIRMATION_REQUIRED, challenge}  (sign it, send the same request again with proof)
   *   401 PROOF_REFUSED / the token; 403 NOT_ADMIN; 400 a malformed request; 404 a device the inbox does not serve
   */
  const nfcAdminCommands = Object.freeze({
    read: input => phoneNfcAdmin.handle({ ...input, op:'read' }),
    map: input => phoneNfcAdmin.handle({ ...input, op: 'map' }),
    remove: input => phoneNfcAdmin.handle({ ...input, op: 'remove' }),
  });
  router.post('/:deviceId/nfc/admin', asyncHandler(async (req, res) => {
    const { deviceId } = req.params;
    if (!phoneInbox?.serves(deviceId)) return notFound(res);
    const verdict = nfcTokenVerdict(req, phoneInbox, deviceId, phoneNfcTokenCheck);
    if (!verdict.ok || verdict.unauthenticated) {
      return refuseToken(res, verdict.reason ?? 'no_token');
    }
    if (typeof phoneNfcAdmin?.handle !== 'function') {
      return res.status(503).json(buildErrorBody({ error: 'Tag admin is not available yet', code: 'NOT_READY' }));
    }
    const body = isRecord(req.body) ? req.body : {};
    if (typeof phoneNfcAdmin.isAdmin === 'function' && !phoneNfcAdmin.isAdmin(deviceId)) {
      return res.status(403).json(await phoneNfcAdmin.handle({ deviceId }));
    }
    if (typeof body.op !== 'string' || !Object.hasOwn(nfcAdminCommands, body.op)) return badRequest(res, 'op must be read, map or remove');
    let out;
    try {
      if (body.edit !== undefined || body.runRevision !== undefined) return badRequest(res,'Invalid admin command');
      out = await nfcAdminCommands[body.op]({
        ...nfcAuthorization(req, phoneInbox, deviceId, phoneNfcTokenCheck),
        revision:body.revision, trigger:body.trigger, personId:body.personId,
        deviceId, requestId: body.requestId, uid: body.uid, contentId: body.contentId,
        lockState: body.lockState, proof: body.proof ?? null,
      });
    } catch (error) {
      const status = accessErrorStatus(error);
      if (!status && !error.accessDecision) throw error;
      return res.sendStatus(status ?? 503);
    }
    if (out.status === 'PROTECTED') return res.status(403).json(out);
    if (out.status === 'STALE_REVISION') return res.status(409).json({...out,refreshRequired:true});
    if (out.status === 'BAD_REQUEST') return badRequest(res, out.message || 'Malformed request');
    if (out.status === 'NOT_ADMIN') return res.status(403).json(out);
    if (out.status === 'CONFIRMATION_REQUIRED') return res.status(428).json(out);
    if (out.status === 'PROOF_REFUSED') return res.status(401).json(out);
    return res.status(200).json(out);
  }));
  registerHttpSelectors(router, '/:deviceId/nfc/admin', 'POST', nfcAdminCommands);

  /**
   * "Keep on this phone", asked from another device (the web's Media app): a durable
   * command for the phone, kept until it acks. Body {contentId, title?, installId?};
   * without installId it is for the install seen last. 202 {queued:{…}}. `/unkeep` the
   * same with {contentId, installId?}. Any device the inbox does not serve: 404.
   */
  /** An inbox error as HTTP: the store unavailable is 503 (try again), two phones 409. */
  const inboxError = (res, err) => {
    if (err?.code === 'STORE_UNAVAILABLE') {
      res.set('Retry-After', '30');
      return res.status(503).json(buildErrorBody({ error: err.message, code: 'STORE_UNAVAILABLE', retryable: true }));
    }
    if (err?.code === 'CHOOSE_PHONE') {
      return res.status(409).json({ ...buildErrorBody({ error: err.message, code: 'CHOOSE_PHONE' }), installs: err.installs ?? [] });
    }
    if (err instanceof TypeError) return badRequest(res, err.message);
    throw err;
  };

  /**
   * "Keep on this phone", asked from another device (the web's Media app): a durable
   * command for the phone, stored before it is answered and kept until the phone acks.
   * Body {contentId, title?, installId?}: without installId it is for the only live
   * install, or waits for the first to poll; two live and none named: 409 CHOOSE_PHONE
   * with {installs}. 202 {queued:{…}}; 503 STORE_UNAVAILABLE (Retry-After) when it could
   * not be stored. `/unkeep` the same with {contentId, installId?}.
   *
   * Trust: like every Media-app route (Play on, the household lists), these take no
   * credential: the backend is reachable only from the household network and its
   * perimeter, and a keep only asks the household's own phone to download household
   * media it would stream anyway. The phone's own requests (poll, ack, report) are the
   * ones that carry its token.
   */
  for (const command of ['keep', 'unkeep']) {
    router.post(`/:deviceId/${command}`, asyncHandler(async (req, res) => {
      const { deviceId } = req.params;
      if (!phoneInbox?.serves(deviceId)) return notFound(res);
      const body = isRecord(req.body) ? req.body : {};
      if (!nonEmpty(body.contentId) || body.contentId.length > 200) return badRequest(res, 'contentId is required');
      if (body.installId !== undefined && !phoneInbox.constructor.installIdOf?.(body.installId)) return badRequest(res, 'installId is not one');
      const origin = req.deviceIdSource === 'header' && nonEmpty(req.deviceId) ? { kind: 'device', id: req.deviceId } : undefined;
      try {
        const envelope = await phoneInbox.queueKeep(deviceId, {
          command, contentId: body.contentId, installId: body.installId,
          title: typeof body.title === 'string' ? body.title : undefined, origin,
        });
        return res.status(202).json({ ok: true, queued: { command, commandId: envelope.commandId, contentId: body.contentId, installId: envelope.installId ?? null, queuedAt: envelope.ts } });
      } catch (err) { return inboxError(res, err); }
    }));
  }

  /**
   * Cancel a keep still waiting for the phone: removed when it was not yet handed
   * over (200 {cancelled:true}); already handed over, it is answered by a removal
   * (200 {cancelled:false, removing:true}). Unknown commandId: 404.
   */
  router.post('/:deviceId/keep/cancel', asyncHandler(async (req, res) => {
    const { deviceId } = req.params;
    if (!phoneInbox?.serves(deviceId)) return notFound(res);
    const body = isRecord(req.body) ? req.body : {};
    if (!nonEmpty(body.commandId) || body.commandId.length > 200) return badRequest(res, 'commandId is required');
    try {
      const result = await phoneInbox.cancelKeep(deviceId, body.commandId);
      if (!result) return res.status(404).json(buildErrorBody({ error: 'No such waiting keep', code: 'NOT_FOUND' }));
      return res.json({ ok: true, ...result });
    } catch (err) { return inboxError(res, err); }
  }));

  /**
   * What the phone keeps, as it last said (per install, with its free space and
   * limit), the installs seen (the one in use first; `live` within 2 min, `gone` after
   * 30 days), the keep commands still waiting (every install), received ones not yet
   * reported, and refusals. Read by the web; any device the inbox does not serve: 404.
   */
  router.get('/:deviceId/keeps', (req, res) => {
    const { deviceId } = req.params;
    if (!phoneInbox?.serves(deviceId)) return notFound(res);
    return res.json({ ok: true, ...phoneInbox.keeps(deviceId) });
  });

  /**
   * The phone's own list of what it keeps (its truth, the whole list each time):
   * {installId, freeBytes?, limitBytes?, items:[{contentId, state, title?, done, total,
   * bytes, totalBytes?, neededBytes?, failed?, reason?, finished?, auto?, trackIds?}]}, state one
   * of the lifecycle states (KEEP_STATES); `auto: true` marks an item the phone kept
   * automatically while listening (books, talks, courses). Device token (or the unauthenticated
   * transition). 204; 503 when it could not be stored.
   */
  router.post('/:deviceId/keeps', asyncHandler(async (req, res) => {
    const { deviceId } = req.params;
    if (!phoneInbox?.serves(deviceId)) return notFound(res);
    if (!inboxAuthorized(phoneInbox, req, res)) return undefined;
    const body = isRecord(req.body) ? req.body : {};
    try {
      await phoneInbox.reportKeeps(deviceId, { installId: body.installId, items: body.items, freeBytes: body.freeBytes, limitBytes: body.limitBytes });
    } catch (err) { return inboxError(res, err); }
    return res.status(204).end();
  }));

  /**
   * What input hardware the ASKING device is declared to have.
   *
   * The browser cannot answer this. There is no web API for "is a keyboard
   * attached"; the closest signal, `pointer: fine`, asks about a MOUSE. The
   * Portal is a touch panel with a bonded Bluetooth keyboard and no mouse, so
   * every keyboard-shaped question answered from media queries got it exactly
   * backwards there — School's Sentence Ladder hid its Dictation and
   * Interpretation rungs on the one device provisioned for them
   * (`data/household/hardware/devices.yml` has declared that keyboard since
   * 2026-09-09; nothing served it).
   *
   * Answers only for a device that named itself `fleet:<name>` — the header
   * `deviceResolver` stamps. `browser:<token>` and a bare User-Agent are not
   * fleet rows and are told so (`device: null`) rather than matched against
   * one: a wrong match here would claim hardware a learner does not have,
   * which is the failure the capability system exists to prevent.
   *
   * Deliberately NOT `/config`, which returns the whole registry — every
   * host, MAC and auth reference in the house. This is asked by a child-facing
   * kiosk page, so it answers one boolean about the asker and nothing else.
   */
  router.get('/self/input', (req, res) => {
    const declared = req.deviceIdSource === 'header' && /^fleet:/.test(req.deviceId || '')
      ? req.deviceId.slice('fleet:'.length)
      : null;
    const device = declared
      ? fleetService.pageConfiguration(declared, req.query.householdId) ?? null
      : null;
    const keyboards = device?.bluetooth_input?.keyboards;
    res.json({
      ok: true,
      device: device ? declared : null,
      keyboard: Array.isArray(keyboards) && keyboards.length > 0,
    });
  });

  router.get('/', (req, res) => {
    const devices = fleetService.list();
    res.json({ ok: true, count: devices.length, devices });
  });

  router.post('/:deviceId/presence', (req, res) => {
    if (!presenceService.configured()) return res.status(503).json({ error: 'presence not configured' });
    const body = req.body || {};
    if (!Array.isArray(body.devices)) return res.status(400).json({ error: 'devices must be an array' });
    const result = presenceService.record(req.params.deviceId, body);
    if (!result) return res.status(403).json({ error: 'device not allowed' });
    return res.json(result);
  });

  // The kiosk just opened another Android app itself (e.g. the menu's Settings
  // pairing screen). The kiosk lets the rest of that app's package through while
  // it is in front, so the backend watches the foreground until the kiosk is back
  // and pulls it home if the trip wanders. Only packages with a policy are
  // guarded; for anything else this answers `guarded: false` and does nothing.
  router.post('/:deviceId/excursion', (req, res) => {
    if (!excursionGuard) return res.status(503).json({ error: 'excursion guard not configured' });
    const { package: pkg, activity } = req.body || {};
    if (!nonEmpty(pkg)) return res.status(400).json({ error: 'package is required' });
    const result = excursionGuard.start({
      deviceId: req.params.deviceId, package: pkg, activity: nonEmpty(activity) ? activity : '',
    });
    return res.status(result.guarded ? 202 : 200).json({ ok: true, ...result });
  });

  router.get('/:deviceId/presence', (req, res) => {
    if (!presenceService.configured()) return res.status(503).json({ error: 'presence not configured' });
    return res.json(presenceService.get(req.params.deviceId));
  });

  // A kiosk (Portal, yellow-room tablet, …) reports a moment of unsupervised-
  // input "friction" (a stray press, a rejected code, a forced video restart).
  // KioskFrictionTracker keeps a short rolling count and republishes it to
  // State Gates as `kiosk.friction-score`, which the `kiosk.friction-ok` gate
  // (fail_open) reads. Fire-and-forget by design — recordFriction never
  // throws, so this route only validates the request shape.
  router.post('/:deviceId/friction-ping', asyncHandler(async (req, res) => {
    // Same-pattern guard as requireSessions/presenceService.configured()
    // above: not a live bug today (always wired in production), but an
    // absent optional collaborator should be a clear 503, not an
    // unhandled TypeError.
    if (!kioskFrictionTracker) {
      return res.status(503).json(buildErrorBody({ error: 'Kiosk friction tracking not configured', code: 'KIOSK_FRICTION_TRACKER_NOT_CONFIGURED' }));
    }
    const { deviceId } = req.params;
    const { kind } = req.body ?? {};
    if (typeof kind !== 'string' || !kind) {
      return res.status(400).json(buildErrorBody({ error: 'kind is required (non-empty string)', code: 'VALIDATION' }));
    }
    await kioskFrictionTracker.recordFriction({ deviceId, kind });
    return res.json({ ok: true });
  }));

  router.post('/audio-bridge/heal', asyncHandler(async (req, res) => {
    return res.status(200).json(await fleetService.healAudioBridge({
      force: !!req.body?.force, deviceId: req.body?.deviceId,
    }));
  }));

  router.get('/:deviceId', asyncHandler(async (req, res) => {
    const result = await fleetService.state(req.params.deviceId);
    if (result.kind === 'not_found') return notFound(res);
    return res.json({ ok: true, ...result.state });
  }));

  // The screens of the device this page belongs to, and which is the main one. None for a device with one screen.
  // Changes ride `device-screens:<deviceId>`, in the same form.
  router.get('/:deviceId/screens', (req, res) => {
    const view = screenPairs?.view(req.params.deviceId);
    res.set('Cache-Control', 'private, no-store');
    return view ? res.json(view) : res.sendStatus(503);
  });

  router.post('/:deviceId/piano/grant', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const { deviceId } = req.params;
    const station = pagesScreen ? await pagesScreen(req)
      : await currentSharedScreen(req, ['POST /api/v1/device/:deviceId/piano/grant']) && req.screen;
    if (!station || station.id !== deviceId || station.householdId !== req.householdId
        || (req.deviceIdSource === 'header' && req.deviceId !== 'fleet:' + deviceId)
        || (req.body?.deviceId != null && req.body.deviceId !== deviceId)
        || (req.body?.householdId != null && req.body.householdId !== req.householdId)
        || !screenGrants?.belongsTo(req.householdId)) return res.sendStatus(403);
    const { op, instanceId, generation, sessionId } = req.body ?? {};
    if (typeof instanceId !== 'string' || !instanceId || instanceId.length > 128
        || !['claim', 'renew', 'release', 'observe'].includes(op)) return res.sendStatus(400);
    if (!screenPairs?.answer(deviceId)) return res.sendStatus(409);
    screenGrants.observe(deviceId);
    if (op === 'observe') return res.sendStatus(204);
    const authority = { householdId: station.householdId, deviceId, instanceId, generation, sessionId };
    if (op === 'release') {
      screenGrants.release(authority);
      return res.sendStatus(204);
    }
    if (op === 'renew' && !screenGrants.current(authority)) return res.sendStatus(409);
    const grant = screenGrants.claim(deviceId, instanceId, op === 'renew' ? generation : undefined);
    if (!grant) return res.sendStatus(409);
    const { epoch, revision } = screenPairs.answer(deviceId);
    return res.json({ ...grant, epoch, revision });
  }));

  router.get('/:deviceId/session', asyncHandler(async (req, res) => {
    if (!requireSessions(sessionService, res)) return;
    const result = sessionService.snapshot(req.params.deviceId);
    // Asleep or not heard from, but home can wake it: a load turns it on first
    // (wake-and-load), so it answers as ready with nothing playing.
    if ((result == null || !result.online) && sessionService.canWake?.(req.params.deviceId)) return res.status(204).end();
    if (result === null || result === undefined) return notFound(res);
    // Installed phone builds predate the explicit remote view.
    res.vary('X-Dayside-Device');
    const remote = req.query.view === 'remote' || req.get('X-Dayside-Device') === 'fleet:phone';
    const snap = remote ? remoteSession(result.snapshot) : result.snapshot;
    if (!result.online) return res.status(503).json({ offline: true, lastKnown: snap, lastSeenAt: result.lastSeenAt });
    if (snap && snap.state === 'idle' && snap.currentItem === null
      && Array.isArray(snap.queue?.items) && snap.queue.items.length === 0) return res.status(204).end();
    return res.status(200).json(snap);
  }));

  router.post('/:deviceId/session/transport', asyncHandler(async (req, res) => {
    if (!requireSessions(sessionService, res)) return;
    const { action, value, commandId, keepMusic, override } = req.body || {};
    if (!nonEmpty(commandId)) return res.status(400).json(buildErrorBody({ error: 'commandId required (non-empty string)' }));
    if (keepMusic !== undefined && !isKeepMusicParam(keepMusic)) return res.status(400).json(buildErrorBody({ error: 'keepMusic must be a boolean when present' }));
    if (!isTransportAction(action)) return res.status(400).json(buildErrorBody({ error: `action must be one of: ${TRANSPORT_ACTIONS.join(', ')}` }));
    if ((action === 'seekAbs' || action === 'seekRel') && !(typeof value === 'number' && Number.isFinite(value))) {
      return res.status(400).json(buildErrorBody({ error: `value must be a finite number for action "${action}"` }));
    }
    if (action === 'rate' && !isPlaybackRate(value)) {
      return res.status(400).json(buildErrorBody({ error: 'value must be a playback rate from 0.25 to 4 in steps of 0.05 for action "rate"' }));
    }
    // Play anyway: only a play may ask to lift the workout's lock, and only by that one word.
    if (override !== undefined && !(action === 'play' && TRANSPORT_OVERRIDES.includes(override))) {
      return res.status(400).json(buildErrorBody({ error: `override must be one of ${TRANSPORT_OVERRIDES.join(', ')}, and only on a play` }));
    }
    const { origin, error: originError } = commandOrigin(req);
    if (originError) return badRequest(res, originError);
    // A move's pause (the phone's Move): moveId and the target ride to the screen,
    // which shows "Playing on <target>" and goes home once the target starts.
    const move = pickMoveParams(req.body);
    return mapCommand(await sessionService.transport(req.params.deviceId, { action, value, commandId, origin, ...(keepMusic !== undefined && action === 'stop' ? { keepMusic } : {}), ...(Object.keys(move).length ? { move } : {}), ...(override !== undefined ? { override } : {}) }), res);
  }));

  // A remote-control press from another device (the phone's D-pad). The screen gets it
  // as an `input` command and delivers it like a gamepad press; 200 once the screen
  // acked delivery, 409 offline, 502 no ack. One press, one request: never retried here.
  router.post('/:deviceId/input', asyncHandler(async (req, res) => {
    if (!requireSessions(sessionService, res)) return;
    const { action, direction, commandId } = req.body || {};
    if (!nonEmpty(commandId)) return res.status(400).json(buildErrorBody({ error: 'commandId required (non-empty string)' }));
    if (!isInputAction(action)) return res.status(400).json(buildErrorBody({ error: `action must be one of: ${INPUT_ACTIONS.join(', ')}` }));
    if (action === 'navigate' && !isInputDirection(direction)) {
      return res.status(400).json(buildErrorBody({ error: `direction must be one of: ${INPUT_DIRECTIONS.join(', ')}` }));
    }
    const { origin, error: originError } = commandOrigin(req);
    if (originError) return badRequest(res, originError);
    return mapCommand(await sessionService.input(req.params.deviceId, { action, direction, commandId, origin }), res);
  }));

  // A command for the document a screen is showing (turn, goTo, zoom, fit, pan, view, layout, close).
  // 200 once the screen acked it, 409 offline, 502 no ack, 422 for a word the screen does not
  // advertise, 400 for a command the contract refuses. Never queued for a screen that is off.
  router.post('/:deviceId/reading', asyncHandler(async (req, res) => {
    if (!requireSessions(sessionService, res)) return;
    const { commandId } = req.body || {};
    if (!nonEmpty(commandId)) return res.status(400).json(buildErrorBody({ error: 'commandId required (non-empty string)' }));
    const checked = validateReadingParams(req.body);
    if (!checked.valid) return res.status(400).json(buildErrorBody({ error: checked.errors.join('; ') }));
    const { origin, error: originError } = commandOrigin(req);
    if (originError) return badRequest(res, originError);
    return mapCommand(await sessionService.reading(req.params.deviceId, { ...readingParams(req.body), commandId, origin }), res);
  }));

  // What an activity on the screen says may be done to it now. The station asks for nothing it does not offer, and a
  // control that has to be confirmed is refused until the person has.
  router.post('/:deviceId/activity-control', asyncHandler(async (req, res) => {
    if (!requireSessions(sessionService, res)) return;
    const { deviceId } = req.params;
    const { commandId, activityId, action, confirmed } = req.body || {};
    for (const [name, value] of Object.entries({ commandId, activityId, action })) {
      if (!nonEmpty(value)) return res.status(400).json(buildErrorBody({ error: `${name} required (non-empty string)`, code: 'VALIDATION' }));
    }
    const { origin, error: originError } = commandOrigin(req);
    if (originError) return badRequest(res, originError);
    const control = activityService?.controlFor(deviceId, activityId, action);
    if (!control || control.available === false) {
      return res.status(409).json(buildErrorBody({ error: 'That cannot be done now', code: 'CONTROL_UNAVAILABLE' }));
    }
    if (control.confirm && confirmed !== true) {
      return res.status(409).json(buildErrorBody({ error: `Confirm "${control.label}" first`, code: 'CONFIRMATION_REQUIRED' }));
    }
    return mapCommand(await sessionService.activity(deviceId, { activityId, action, commandId, origin, ...(control.saves && { saves: true }) }), res);
  }));

  // Cancellation is coordinated before a cold screen owns a session. A claim
  // is only a delivery gate, never a playback/queue confirmation receipt.
  router.post('/:deviceId/session/item-action/:operationId/:action', asyncHandler(async (req, res) => {
    const { deviceId, operationId, action } = req.params;
    if (!['claim', 'cancel', 'abort'].includes(action) || !nonEmpty(operationId)) return res.status(400).json({ ok: false, code: 'VALIDATION' });
    if (!dispatchService?.claimItemAction) return res.status(503).json({ ok: false, code: 'ITEM_ACTION_UNSUPPORTED' });
    const result = action === 'claim' ? dispatchService.claimItemAction(deviceId, operationId) : dispatchService.cancelItemAction(deviceId, operationId, { force: action === 'abort' });
    return res.json(result);
  }));

  router.post('/:deviceId/session/queue/:op', asyncHandler(async (req, res) => {
    if (!requireSessions(sessionService, res)) return;
    const { deviceId, op } = req.params;
    const { contentId, queueItemId, from, to, items, clearRest, commandId } = req.body || {};
    if (!isQueueOp(op)) return res.status(400).json(buildErrorBody({ error: `Unknown queue op "${op}"; must be one of: ${QUEUE_OPS.join(', ')}`, code: 'VALIDATION' }));
    if (!nonEmpty(commandId)) return res.status(400).json(buildErrorBody({ error: 'commandId required (non-empty string)' }));
    const { origin, error: originError } = commandOrigin(req);
    if (originError) return badRequest(res, originError);
    if (op === 'item-action' || op === 'undo') {
      const { kind, item, collectionItems, operationId, tappedAt } = req.body;
      const params = { op, operationId, ...(op === 'item-action' ? { kind, item, collectionItems, tappedAt, clearRest, queueItemId } : {}) };
      const checked = validateCommandEnvelope(buildCommandEnvelope({ targetDevice: deviceId, commandId, command: 'queue', params }));
      if (!checked.valid) return res.status(400).json(buildErrorBody({ error: checked.errors.join('; '), code: 'VALIDATION' }));
      return mapCommand(await sessionService.queue(deviceId, commandId, params, origin), res);
    }
    if (['play-now', 'play-next', 'add-up-next', 'add'].includes(op) && !nonEmpty(contentId)) {
      return res.status(400).json(buildErrorBody({ error: `contentId required (non-empty string) for op "${op}"` }));
    }
    if (['remove', 'jump'].includes(op) && !nonEmpty(queueItemId)) {
      return res.status(400).json(buildErrorBody({ error: `queueItemId required (non-empty string) for op "${op}"` }));
    }
    if (op === 'reorder') {
      const hasFromTo = nonEmpty(from) && nonEmpty(to);
      const hasItems = Array.isArray(items) && items.length > 0 && items.every(nonEmpty);
      if (!hasFromTo && !hasItems) return res.status(400).json(buildErrorBody({ error: 'reorder requires either (from + to) or a non-empty items array of strings' }));
    }
    const params = { op, ...normalizePlaybackQuality(req.body) };
    if (contentId !== undefined) params.contentId = contentId;
    if (queueItemId !== undefined) params.queueItemId = queueItemId;
    if (from !== undefined) params.from = from;
    if (to !== undefined) params.to = to;
    if (items !== undefined) params.items = items;
    if (clearRest !== undefined) params.clearRest = clearRest;
    // A move's play-now on the target: the screen shows its move card at once.
    Object.assign(params, pickMoveParams(req.body));
    return mapCommand(await sessionService.queue(deviceId, commandId, params, origin), res);
  }));

  router.put('/:deviceId/session/shuffle', asyncHandler(async (req, res) => {
    if (!requireSessions(sessionService, res)) return;
    const { enabled, commandId } = req.body || {};
    if (!nonEmpty(commandId)) return res.status(400).json(buildErrorBody({ error: 'commandId required (non-empty string)' }));
    if (typeof enabled !== 'boolean') return res.status(400).json(buildErrorBody({ error: 'enabled must be a boolean' }));
    return mapCommand(await sessionService.config(req.params.deviceId, { setting: 'shuffle', value: enabled, commandId }), res);
  }));

  router.put('/:deviceId/session/repeat', asyncHandler(async (req, res) => {
    if (!requireSessions(sessionService, res)) return;
    const { mode, commandId } = req.body || {};
    if (!nonEmpty(commandId)) return res.status(400).json(buildErrorBody({ error: 'commandId required (non-empty string)' }));
    if (!isRepeatMode(mode)) return res.status(400).json(buildErrorBody({ error: `mode must be one of: ${REPEAT_MODES.join(', ')}` }));
    return mapCommand(await sessionService.config(req.params.deviceId, { setting: 'repeat', value: mode, commandId }), res);
  }));

  router.put('/:deviceId/session/shader', asyncHandler(async (req, res) => {
    if (!requireSessions(sessionService, res)) return;
    const body = req.body || {}; const { commandId } = body;
    const hasShader = Object.prototype.hasOwnProperty.call(body, 'shader'); const shader = body.shader;
    if (!nonEmpty(commandId)) return res.status(400).json(buildErrorBody({ error: 'commandId required (non-empty string)' }));
    if (!hasShader || (shader !== null && typeof shader !== 'string')) return res.status(400).json(buildErrorBody({ error: 'shader must be a string or null' }));
    return mapCommand(await sessionService.config(req.params.deviceId, { setting: 'shader', value: shader, commandId }), res);
  }));

  // --- Screen session flags (RQ-PLAY-10, RQ-STEER-19, RQ-STEER-20) -------
  // Each is a `config` command; the screen publishes the result in
  // `snapshot.controls` (tech doc §6.6).
  const sessionFlag = (path, setting, field, isValid, describe) => {
    router.put(`/:deviceId/session/${path}`, asyncHandler(async (req, res) => {
      if (!requireSessions(sessionService, res)) return;
      const body = req.body || {};
      if (!nonEmpty(body.commandId)) return badRequest(res, 'commandId required (non-empty string)');
      if (!isValid(body[field])) return badRequest(res, `${field} ${describe}`);
      const { origin, error: originError } = commandOrigin(req);
      if (originError) return badRequest(res, originError);
      return mapCommand(await sessionService.config(req.params.deviceId, {
        setting, value: body[field], commandId: body.commandId, origin,
      }), res);
    }));
  };
  sessionFlag('add-only', 'addOnly', 'enabled', v => typeof v === 'boolean', 'must be a boolean');
  sessionFlag('end-of-queue', 'endOfQueue', 'mode', isEndOfQueueMode, `must be one of: ${END_OF_QUEUE_MODES.join(', ')}`);
  sessionFlag('stop-after-current', 'stopAfterCurrent', 'enabled', v => typeof v === 'boolean', 'must be a boolean');

  // --- Screen session actions (RQ-STEER-12, RQ-STEER-20, RQ-STEER-21) -----
  const sessionAction = (path, action, pickParams = () => ({})) => {
    router.post(`/:deviceId/session/${path}`, asyncHandler(async (req, res) => {
      if (!requireSessions(sessionService, res)) return;
      const body = req.body || {};
      if (!nonEmpty(body.commandId)) return badRequest(res, 'commandId required (non-empty string)');
      const params = pickParams(body);
      const checked = validateSessionActionParams({ action, ...params });
      if (!checked.valid) return badRequest(res, checked.errors.join('; '));
      const { origin, error: originError } = commandOrigin(req);
      if (originError) return badRequest(res, originError);
      return mapCommand(await sessionService.session(req.params.deviceId, {
        action, params, commandId: body.commandId, origin,
      }), res);
    }));
  };
  sessionAction('sleep-timer', 'sleep-timer', (body) => ({
    ...(body.minutes !== undefined ? { minutes: body.minutes } : {}),
    ...(body.atEnd !== undefined ? { atEnd: body.atEnd } : {}),
  }));
  sessionAction('sleep-timer/cancel', 'cancel-sleep-timer');
  sessionAction('sleep-timer/resume', 'resume-sleep');
  sessionAction('put-back', 'put-back', (body) => (nonEmpty(body.noteId) ? { noteId: body.noteId } : {}));
  sessionAction('countdown/cancel', 'cancel-countdown');
  sessionAction('countdown/start-now', 'start-next-now');
  // Player features (P2, tech doc §4.11): subtitles/audio language, Show
  // briefly, music behind a slideshow.
  sessionAction('tracks', 'set-tracks', (body) => ({
    ...(body.audio !== undefined ? { audio: body.audio } : {}),
    ...(body.subtitle !== undefined ? { subtitle: body.subtitle } : {}),
  }));
  sessionAction('brief/close', 'close-brief');
  sessionAction('quality', 'set-quality', normalizePlaybackQualityChange);
  sessionAction('music-behind', 'music-behind', (body) => ({
    op: body.op,
    ...(body.contentId !== undefined ? { contentId: body.contentId } : {}),
    ...(typeof body.title === 'string' ? { title: body.title.slice(0, 200) } : {}),
  }));

  // Start progress / last failure for one screen, readable by every device
  // (RQ-HOUSE-04). Live updates ride `device-start:<deviceId>`.
  router.get('/:deviceId/start-status', (req, res) => {
    if (!startStatusService?.get) {
      return res.status(503).json(buildErrorBody({ error: 'Start status not configured', code: 'START_STATUS_UNAVAILABLE' }));
    }
    return res.json({ ok: true, status: startStatusService.get(req.params.deviceId) ?? null });
  });

  router.post('/:deviceId/session/claim', asyncHandler(async (req, res) => {
    if (!requireSessions(sessionService, res)) return;
    const { commandId } = req.body || {};
    if (!nonEmpty(commandId)) return res.status(400).json(buildErrorBody({ error: 'commandId required (non-empty string)', code: 'VALIDATION' }));
    const { origin, error: originError } = commandOrigin(req);
    if (originError) return badRequest(res, originError);
    const result = await sessionService.claim(req.params.deviceId, commandId, origin);
    if (result?.ok === true) return res.status(200).json({ ok: true, commandId: result.commandId ?? commandId,
      snapshot: result.snapshot, stoppedAt: result.stoppedAt });
    return mapCommand(result, res);
  }));

  router.post('/:deviceId/session/handoff', asyncHandler(async (req, res) => {
    if (!requireSessions(sessionService, res)) return;
    const body = req.body;
    if (!isRecord(body) || Object.keys(body).some((key) => key !== 'commandId' && key !== 'params')) {
      return res.status(400).json(buildErrorBody({ error: 'handoff request must contain only commandId and params', code: 'VALIDATION' }));
    }
    const { commandId, params } = body;
    if (!nonEmpty(commandId)) return res.status(400).json(buildErrorBody({ error: 'commandId required (non-empty string)', code: 'VALIDATION' }));
    if (!isRecord(params)) return res.status(400).json(buildErrorBody({ error: 'params required (object)', code: 'VALIDATION' }));
    const validation = validateHandoffParams(params);
    if (!validation.valid) return res.status(400).json(buildErrorBody({ error: validation.errors[0], code: 'VALIDATION', details: validation.errors }));
    const deviceId = req.params.deviceId;
    const command = { targetDevice: deviceId, command: 'handoff', commandId, params };
    return mapHandoffCommand(await sessionService.handoff(deviceId, { commandId, params }), command, deviceId, res);
  }));

  router.put('/:deviceId/session/volume', asyncHandler(async (req, res) => {
    if (!requireSessions(sessionService, res)) return;
    const { level, commandId } = req.body || {};
    if (!nonEmpty(commandId)) return res.status(400).json(buildErrorBody({ error: 'commandId required (non-empty string)' }));
    if (typeof level !== 'number' || !Number.isInteger(level) || level < 0 || level > 100) {
      return res.status(400).json(buildErrorBody({ error: 'level must be an integer between 0 and 100' }));
    }
    return mapCommand(await sessionService.config(req.params.deviceId, { setting: 'volume', value: level, commandId }), res);
  }));

  /**
   * A phone moves one channel of a screen's audio mix: { commandId, channel,
   * level?|step?, muted?|toggleMute? }. The screen applies it and acks by outcome.
   * An offline screen is written on the server directly (it reads the mix when it
   * comes back): 200 { ok, appliedAs, offline: true }. Only DEVICE_OFFLINE falls
   * back — an ack timeout may mean the screen already applied it, and a step
   * applied twice is two steps.
   */
  router.put('/:deviceId/session/mix', asyncHandler(async (req, res) => {
    if (!requireSessions(sessionService, res)) return;
    const body = req.body || {};
    if (!nonEmpty(body.commandId)) return res.status(400).json(buildErrorBody({ error: 'commandId required (non-empty string)' }));
    const value = pickMixValue(body);
    const errors = validateMixValue(value);
    if (errors.length) return res.status(400).json(buildErrorBody({ error: 'Invalid mix value', code: 'INVALID_VALUE', details: errors }));
    const deviceId = req.params.deviceId;
    const result = await sessionService.config(deviceId, { setting: 'mix', value, commandId: body.commandId });
    if (result?.code === ERROR_CODES.DEVICE_OFFLINE && audioMix?.applyMixCommand) {
      // The commandId goes along: the phone retries an unanswered step with the
      // same id, and the use case applies one id once.
      const direct = await audioMix.applyMixCommand({ deviceId, value, origin: 'remote', commandId: body.commandId });
      if (direct.ok) return res.status(200).json({ ok: true, appliedAs: direct.appliedAs, offline: true });
      return res.status(MIX_REFUSAL_HTTP_STATUS[direct.code] ?? 502).json(buildErrorBody({ error: 'Mix change refused', code: direct.code }));
    }
    return mapCommand(result, res);
  }));

  // The settings that are one checked value: `valueOf(body)` answers it, or undefined to refuse with `needs`.
  const putSetting = (setting, valueOf, needs) => router.put(`/:deviceId/session/${setting}`, asyncHandler(async (req, res) => {
    if (!requireSessions(sessionService, res)) return;
    const body = req.body || {};
    if (!nonEmpty(body.commandId)) return res.status(400).json(buildErrorBody({ error: 'commandId required (non-empty string)' }));
    const value = valueOf(body);
    if (value === undefined) return res.status(400).json(buildErrorBody({ error: needs }));
    return mapCommand(await sessionService.config(req.params.deviceId, { setting, value, commandId: body.commandId }), res);
  }));
  // How the picture meets the screen: fit (letterbox), zoom (crop to fill), fill (stretch).
  putSetting('fit', ({ mode }) => (isFitMode(mode) ? mode : undefined), `mode must be one of: ${FIT_MODES.join(', ')}`);
  // The part of the film that is shown: how close, and what is in the middle.
  putSetting('picture', ({ zoom, x, y }) => (isPictureView({ zoom, x, y }) ? { zoom, x, y } : undefined), 'zoom (1..4), x and y (0..1) are required');
  // The player's own fullscreen (no sidebar or footer), on a screen whose app has one.
  putSetting('fullscreen', ({ on }) => (typeof on === 'boolean' ? on : undefined), 'on must be a boolean');

  // Playback speed on a screen (the peek / remote speed control).
  router.put('/:deviceId/session/rate', asyncHandler(async (req, res) => {
    if (!requireSessions(sessionService, res)) return;
    const { rate, commandId } = req.body || {};
    if (!nonEmpty(commandId)) return res.status(400).json(buildErrorBody({ error: 'commandId required (non-empty string)' }));
    if (typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0.25 || rate > 4) {
      return res.status(400).json(buildErrorBody({ error: 'rate must be a number between 0.25 and 4' }));
    }
    return mapCommand(await sessionService.config(req.params.deviceId, { setting: 'playbackRate', value: rate, commandId }), res);
  }));

  router.get('/:deviceId/on', asyncHandler(async (req, res) => {
    const result = await fleetService.powerOn(req.params.deviceId, req.query.display);
    return result.kind === 'not_found' ? notFound(res) : res.json(result.result);
  }));

  router.get('/:deviceId/off', asyncHandler(async (req, res) => {
    const result = await fleetService.powerOff(req.params.deviceId, {
      display: req.query.display,
      force: req.query.force === 'true',
    });
    if (result.kind === 'not_found') return notFound(res);
    if (result.kind === 'busy') {
      const body = buildErrorBody({ error: 'Active videocall in progress', code: ERROR_CODES.DEVICE_BUSY });
      body.hint = 'Use ?force=true to override'; return res.status(409).json(body);
    }
    return res.json(result.result);
  }));

  // Power on when off, off when on (the phone remote's power button). The reply's
  // `action` says which ran; turning off keeps /off's video-call guard.
  router.get('/:deviceId/toggle', asyncHandler(async (req, res) => {
    const result = await fleetService.toggle(req.params.deviceId, req.query.display);
    if (result.kind === 'not_found') return notFound(res);
    if (result.kind === 'busy') {
      return res.status(409).json(buildErrorBody({ error: 'Active videocall in progress', code: ERROR_CODES.DEVICE_BUSY }));
    }
    return res.json(result.result);
  }));

  router.get('/:deviceId/screen/toggle', asyncHandler(async (req, res) => {
    const result = await screenService.toggle(req.params.deviceId);
    return result.kind === 'not_found' ? notFound(res) : res.json(result.body);
  }));

  router.get('/:deviceId/screen/override', asyncHandler(async (req, res) => res.json(screenService.override(req.params.deviceId))));

  router.post('/:deviceId/screen/override', asyncHandler(async (req, res) => {
    const state = req.body?.state;
    if (state !== 'on' && state !== 'off') return res.status(400).json(buildErrorBody({ error: `Invalid override state '${state}' (expected 'on'|'off')` }));
    const result = await screenService.setOverride(req.params.deviceId, state, parseRequestedMinutes(req.body?.minutes));
    return result.kind === 'not_found' ? notFound(res) : res.json(result.body);
  }));

  router.delete('/:deviceId/screen/override', asyncHandler(async (req, res) => res.json(screenService.clearOverride(req.params.deviceId))));

  router.get('/:deviceId/screen/:state', asyncHandler(async (req, res) => {
    const { deviceId, state } = req.params;
    if (state !== 'on' && state !== 'off') return res.status(400).json(buildErrorBody({ error: `Invalid screen state '${state}' (expected 'on' or 'off')` }));
    const result = await screenService.setScreen(deviceId, state);
    return result.kind === 'not_found' ? notFound(res) : res.json(result.result);
  }));

  router.post('/:deviceId/screen/suppress-wake', asyncHandler(async (req, res) => {
    return res.json(screenService.suppressWake(req.params.deviceId, parseRequestedMinutes(req.body?.minutes)));
  }));

  // Warm the start while the item is only being LOOKED at (Media info view).
  // Server-side only: no power, wake, load or command reaches the screen —
  // those stay behind PLAY (`/on`, `/load`). Best-effort: a failed warm-up is
  // still 200 so the caller never treats it as a failed start.
  router.post('/:deviceId/prepare', asyncHandler(async (req, res) => {
    if (!prepareService?.configured?.()) return res.status(501).json(buildErrorBody({ error: 'Preparation not configured' }));
    const contentId = req.body?.contentId;
    if (!nonEmpty(contentId)) return badRequest(res, 'contentId required (non-empty string)');
    const result = await prepareService.prepare(req.params.deviceId, contentId);
    if (result.kind === 'not_found') return notFound(res);
    return res.json({ ok: result.status === 'ok', deviceId: req.params.deviceId, status: result.status, contentId: result.contentId, ms: result.ms });
  }));

  router.get('/:deviceId/load', asyncHandler(async (req, res) => {
    const { deviceId } = req.params; const query = parseLoadQuery(req.query);
    const badPlace = readDisplayPlace(query);
    if (badPlace) return badRequest(res, badPlace);
    // "Replace it?": a caller that sends ifBusy=ask is told what the screen is showing, once, instead of
    // interrupting it; replaceOk=1 is its yes. Neither word reaches the player. Callers that send neither
    // (Home Assistant, scripts, older phones) replace without a word, as before.
    const askIfBusy = query.ifBusy === 'ask'; const replace = query.replaceOk === '1' || query.replaceOk === 'true' || query.replaceOk === true;
    delete query.ifBusy; delete query.replaceOk;
    dispatchService.logLoadStart(deviceId, query);
    if (!dispatchService.configured()) return sendInternalError(res, buildErrorBody({ error: 'WakeAndLoadService not configured' }));
    if (askIfBusy && !replace) {
      const open = sessionService?.busyWith?.(deviceId) ?? null;
      if (open) {
        return res.status(409).json({ ...buildErrorBody({ error: `The screen is showing ${open.title || 'something'}. Replace it?`, code: ERROR_CODES.SCREEN_BUSY }), deviceId, showing: open });
      }
    }
    const input = dispatchService.checkInput(deviceId);
    if (!input.ok) {
      dispatchService.logInputFailure(deviceId, input);
      return res.status(503).json({ ok: false, deviceId, failedStep: 'input', error: input.error, keyboardId: input.keyboardId });
    }
    // Attribute the dispatch to the asking device (header). A caller that
    // names no device (Home Assistant, a script) gets the automation origin
    // WakeAndLoad stamps, which Add only exempts.
    const loadOrigin = req.deviceIdSource === 'header' && nonEmpty(req.deviceId)
      ? { origin: { kind: 'device', id: req.deviceId } } : {};
    const senderId = senderOf(req);
    const result = await dispatchService.load(deviceId, query, { ...loadOrigin, ...(senderId && { senderId }) });
    let status = 200; let extra = null;
    if (result.error === 'Device not found') status = 404;
    else if (result.failedStep === 'prewarm' && result.permanent === true) {
      status = 422; extra = { code: ERROR_CODES.CONTENT_NOT_FOUND };
    }
    // The receiver said what it takes and does not take this load (the capability gate, as for any command).
    else if (result.failedStep === 'load') status = LOAD_REFUSALS.get(result.code) ?? 200;
    return res.status(status).json(extra ? { ...result, ...extra } : result);
  }));

  router.post('/:deviceId/load', asyncHandler(async (req, res) => {
    const { deviceId } = req.params; const body = req.body || {};
    if (body.mode !== 'adopt') return res.status(400).json(buildErrorBody({
      error: 'POST /device/:id/load currently only supports mode: "adopt"', code: 'VALIDATION' }));
    if (!dispatchService.configured()) return sendInternalError(res, buildErrorBody({ error: 'WakeAndLoadService not configured' }));
    const { snapshot, dispatchId } = body;
    if (!nonEmpty(dispatchId)) return res.status(400).json(buildErrorBody({ error: 'dispatchId required (non-empty string)', code: 'VALIDATION' }));
    const validation = validateSessionSnapshot(snapshot);
    if (!validation.valid) return res.status(400).json(buildErrorBody({ error: `Invalid snapshot: ${validation.errors[0]}`,
      code: 'VALIDATION', details: validation.errors }));
    try {
      const cached = await dispatchService.adopt(deviceId, snapshot, dispatchId);
      const status = cached.kind === 'device_not_found' ? 404 : (cached.kind === 'adopted' ? 200 : 502);
      return res.status(status).json({
        ...cached.result,
        adopted: cached.result?.ok === true,
        dispatchId: cached.dispatchId,
      });
    } catch (err) {
      if (err?.code === ERROR_CODES.IDEMPOTENCY_CONFLICT) {
        dispatchService.logConflict(deviceId, dispatchId);
        return res.status(409).json(buildErrorBody({ error: err.message, code: ERROR_CODES.IDEMPOTENCY_CONFLICT }));
      }
      throw err;
    }
  }));

  router.post('/:deviceId/reboot', asyncHandler(async (req, res) => {
    const result = await fleetService.reboot(req.params.deviceId);
    return result.kind === 'not_found' ? notFound(res) : res.json(result.result);
  }));

  router.post('/:deviceId/recover', asyncHandler(async (req, res) => {
    const result = await recoveryService.recover(req.params.deviceId, (req.body || {}).reloadQuery);
    if (result.kind === 'not_found') return notFound(res);
    if (result.kind === 'failed') {
      const body = buildErrorBody({ error: result.error }); body.method = result.method;
      return res.status(502).json(body);
    }
    return res.json(result.body);
  }));

  // Read the panel's actual hardware level, plus the policy governing it. The
  // whole reason this exists: the software layers can all read 100 while the
  // hardware sits at 55, and nothing in the API used to say so.
  router.get('/:deviceId/volume', asyncHandler(async (req, res) => {
    const result = await fleetService.volumeState(req.params.deviceId);
    if (result.kind === 'not_found') return notFound(res);
    if (result.kind === 'unsupported') return res.status(400).json(buildErrorBody({ error: 'Device does not support volume control' }));
    return res.json(result.result);
  }));

  // Time-boxed permission to exceed the everyday cap. Never above the device's
  // boost_max, and it reverts on its own when the window closes.
  router.post('/:deviceId/volume/boost', asyncHandler(async (req, res) => {
    const { level, minutes } = req.body || {};
    if (!Number.isInteger(level) || level < 0 || level > 100) {
      return res.status(400).json(buildErrorBody({ error: 'level must be an integer between 0 and 100' }));
    }
    if (!Number.isFinite(Number(minutes)) || Number(minutes) <= 0) {
      return res.status(400).json(buildErrorBody({ error: 'minutes must be a positive number' }));
    }
    const result = await fleetService.boostVolume(req.params.deviceId, { level, minutes: Number(minutes) });
    if (result.kind === 'not_found') return notFound(res);
    if (result.kind === 'unsupported') return res.status(400).json(buildErrorBody({ error: 'Device does not support volume control' }));
    if (result.kind === 'ungoverned') {
      return res.status(409).json(buildErrorBody({
        error: 'Device has no volume cap to boost past',
        code: 'NO_VOLUME_POLICY',
      }));
    }
    return res.json(result.result);
  }));

  router.delete('/:deviceId/volume/boost', asyncHandler(async (req, res) => {
    const result = await fleetService.clearVolumeBoost(req.params.deviceId);
    if (result.kind === 'not_found') return notFound(res);
    if (result.kind === 'unsupported') return res.status(400).json(buildErrorBody({ error: 'Device does not support volume control' }));
    return res.json(result.result);
  }));

  // A level 0-100, or '+' / '-' for one hardware step from the level the device reports.
  router.get('/:deviceId/volume/:level', asyncHandler(async (req, res) => {
    const parsedLevel = parseInt(req.params.level, 10);
    const result = await fleetService.volume(req.params.deviceId,
      Number.isNaN(parsedLevel) ? req.params.level : parsedLevel);
    if (result.kind === 'not_found') return notFound(res);
    if (result.kind === 'unsupported') return res.status(400).json(buildErrorBody({ error: 'Device does not support volume control' }));
    return res.json(result.result);
  }));

  router.get('/:deviceId/audio/:audioDevice', asyncHandler(async (req, res) => {
    const result = await fleetService.audio(req.params.deviceId, req.params.audioDevice);
    if (result.kind === 'not_found') return notFound(res);
    if (result.kind === 'unsupported') return res.status(400).json(buildErrorBody({ error: 'Device does not support audio device control' }));
    return res.json(result.result);
  }));

  recordEmbeddedAuthority(router, 'device', [
    'get /:deviceId/commands',
    'post /:deviceId/ack',
    'post /:deviceId/otp/enroll',
    'post /:deviceId/tablet-escape',
    'post /:deviceId/nfc/taps',
    'post /:deviceId/nfc/admin',
    'post /:deviceId/keeps',
  ]);
  return router;
}

export default createDeviceRouter;

function phonePartition(phone) {
  const { householdId, personId, accountId } = phone.owner;
  return sha256Text(JSON.stringify([
    householdId, personId, accountId, phone.credentialId, phone.bindingRevision,
  ]));
}

// Only the exact mounted handler can attest to the embedded registry check.
// In particular a replacement at the same URL does not inherit its authority.
const embeddedDeviceChecks = new WeakMap();
function checkedHandler(path, handle) {
  embeddedDeviceChecks.set(handle, '/api/v1/device/' + path);
  return handle;
}

export function hasEmbeddedDeviceCheck(path, handler) {
  return embeddedDeviceChecks.get(handler) === path;
}

async function verifiedPhone(registry, req) {
  const credential = /^Bearer (\S+)$/.exec(req.get('Authorization') || '')?.[1];
  const phone = await registry.verify({ credential, usage: 'phone-inbox', originHouseholdId: req.householdId });
  return phone?.kind === 'device' && phone.owner && phone.id === req.params.deviceId ? phone : null;
}

export const OFFLINE_LEASE_DEFAULT_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * How long a phone may use what it holds without reaching home, from the
 * household's setting for that phone. Anything that is not a number between
 * one hour and a year falls back to the default, so a typo cannot lock a phone
 * out or keep a lost one working for good.
 */
export function offlineLeaseMs(days) {
  const value = typeof days === 'number' && Number.isFinite(days) && days >= 1 / 24 && days <= 365
    ? days : OFFLINE_LEASE_DEFAULT_DAYS;
  return Math.round(value * DAY_MS);
}

/**
 * The phone receives an opaque storage partition for its verified owner, and a
 * lease on it. `leaseDays(deviceId)` reads the household's setting on each request.
 */
export function phoneOfflineBinding(registry, { leaseDays = () => undefined } = {}) {
  return checkedHandler(':deviceId/offline-binding', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!req.secure || !req.householdId) return res.sendStatus(403);
    const phone = await verifiedPhone(registry, req);
    if (!phone) return res.sendStatus(401);
    return res.json({ partition: phonePartition(phone), bindingRevision: phone.bindingRevision,
      until: Date.now() + offlineLeaseMs(leaseDays(phone.id)) });
  }));
}

/** The installed playback recorder stores the primary household's media progress. */
export function phoneProgress({ registry, householdId, runAuthorized, record }) {
  return checkedHandler(':deviceId/offline-progress', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!req.secure || !householdId || req.householdId !== householdId) return res.sendStatus(403);
    const action = 'media.offline-progress';
    const id = req.params.deviceId;
    const resource = { householdId, type: 'device', id };
    const verify = async () => {
      const phone = await verifiedPhone(registry, req);
      if (!phone || String(phone.bindingRevision) !== req.get('X-Dayside-Binding-Revision')
          || phonePartition(phone) !== req.get('X-Dayside-Partition')) return null;
      const grants = phone.grants.filter(g => g.scope === 'resource' && g.action === action
        && g.resource.type === resource.type && g.resource.id === id && phone.householdId === householdId);
      return grants.length ? { ...phone, grants } : null;
    };
    const phone = await verify();
    if (!phone) return res.sendStatus(403);
    const { type, assetId, seconds, percent, title, listId, naturalEnd, observedAt, sessionId, rate, sentAt } = req.body ?? {};
    if (typeof type !== 'string' || typeof assetId !== 'string' || !assetId.startsWith(type + ':')
        || !Number.isFinite(seconds) || !Number.isFinite(percent) || (seconds < 10 && percent < 90)) return res.sendStatus(400);
    const revalidate = async () => (await verify())?.version === phone.version;
    try {
      const result = await runAuthorized({
        action, resource, revalidate, ctx: {
          householdId, actor: { kind: 'device', id }, credentialGrants: phone.grants,
          surface: 'service', evidence: [{ kind: 'device', expiresAt: Date.now() + 30000 }],
        },
      }, async () => {
        if (!await revalidate()) return null;
        return record({ type, assetId, seconds, percent, title, listId, naturalEnd, observedAt, sessionId, rate, sentAt,
          deviceId: 'fleet:' + id, spotDeviceId: 'fleet:' + id });
      });
      return result == null ? res.sendStatus(403) : res.json(result);
    } catch (error) {
      if (error.accessDecision) return res.sendStatus(403);
      throw error;
    }
  }));
}

/** What kind of screen signed in: a browser says so, our Android app and Linux terminal by their HTTP client. */
const stationKeeper = req => {
  if (req.body?.browser === true) return 'browser';
  const agent = req.get('user-agent') ?? '';
  return agent.startsWith('Dalvik/') ? 'android' : agent === 'node' || agent.includes(' DaysideTerminal/') ? 'terminal' : null;
};

/** Public bootstrap endpoints authenticate with the one-use claim or Keystore proof. */
/** `reports` keeps what paired screens say about themselves (DeviceReportService). */
/** `pairs` says which of two screens is in charge (ScreenPairService). */
/** `hardware` answers for the station's equipment and who may see it (StationHardwareService). */
/** `manifests` keeps the list of hardware each device can see (HardwareManifests). */
export function stationRouter(registry, { reports = null, manifests = null, pairs = null, screens, recoveryRoles, logger, hardware } = {}) {
  const corrected = new Map();
  const unkept = new Set();
  /** A device must get its commands whatever becomes of its manifest. Said once, because it comes with every report. */
  const keep = (householdId, deviceId, manifest) => {
    try {
      manifests?.receive(householdId, deviceId, manifest);
      unkept.delete(deviceId);
    } catch (error) {
      if (!unkept.has(deviceId)) logger?.warn?.('hardware.manifest.not-kept', { deviceId, error: error.name });
      unkept.add(deviceId);
    }
  };
  /** Whether a screen was last told something else. Answered at once, and once only, so no screen can ask in a loop. */
  const outdated = (id, seen) => {
    const now = pairs?.answer(id);
    if (!now || !isRecord(seen)) return false;
    const same = (now.lead === null || now.lead === seen.lead) && JSON.stringify(now.displays) === JSON.stringify(seen.displays ?? []);
    const told = JSON.stringify([now.lead, now.displays]);
    if (same || corrected.get(id) === told) { if (same) corrected.delete(id); return false; }
    corrected.set(id, told);
    return true;
  };
  const router = express.Router();
  for (const [path, method] of [
    ['pair', 'requestPairing'], ['redeem', 'redeemStation'], ['challenge', 'stationChallenge'], ['session', 'stationSession'],
  ]) {
    router.post('/' + path, checkedHandler('station/' + path, asyncHandler(async (req, res) => {
      res.set('Cache-Control', 'no-store');
      const result = await registry[method]({ ...req.body, householdId: req.householdId, ...(path === 'session' && { keeper: stationKeeper(req) }) });
      if (!result) return res.sendStatus(401);
      // A browser page must not hold the session itself, so the server sets it.
      if (path === 'session' && req.body?.browser === true) {
        // The session's own expiry decides. This only clears the cookie afterwards.
        res.set('Set-Cookie', `__Host-dayside_station=${result.credential}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=300`);
        return res.json({ expiresAt: result.expiresAt });
      }
      return res.json(result);
    })));
  }
  // A paired screen says how it is, and waits here for something to do. The session it was
  // given above is sent as a bearer, so a page on the screen cannot speak for it.
  router.post('/report', checkedHandler('station/report', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const credential = /^Bearer (\S+)$/.exec(req.get('Authorization') ?? '')?.[1];
    const station = credential ? await registry.verifyStation(credential, req.householdId) : null;
    if (station?.kind !== 'device' || station.householdId !== req.householdId) return res.sendStatus(401);
    if (!reports) return res.sendStatus(503);
    const { report, results, wait, seen } = isRecord(req.body) ? req.body : {};
    if (report?.hardware && screens && screens.deviceOf(station.id) !== station.id) return res.sendStatus(403);
    const kept = reports.receive(station.id, { report, results, householdId: req.householdId });
    if (!kept.ok) return res.status(400).json({ ok: false, error: kept.error });
    // Every screen of a device is fed by one machine, so they have one list.
    if (report.manifest !== undefined) keep(req.householdId, screens?.deviceOf(station.id) ?? station.id, report.manifest);
    let gone = false;
    const commands = await reports.collect(station.id, outdated(station.id, seen) ? 0 : wait, stop => res.once('close', () => { gone = !res.writableEnded; stop(); }));
    const pair = pairs?.answer(station.id);
    return gone ? undefined : res.json({ commands, ...(pair && { lead: pair.lead, displays: pair.displays }) });
  })));
  if (reports) {
    if (typeof hardware?.request !== 'function' || typeof hardware.access !== 'function') throw new Error('hardware.request and hardware.access are required');
    const route = (suffix, action) => checkedHandler('station/hardware' + suffix, asyncHandler(async (req, res) => {
      res.set('Cache-Control', 'private, no-store');
      const post = req.method === 'POST';
      const origin = req.get('Origin');
      if (['cross-site', 'same-site'].includes(req.get('Sec-Fetch-Site'))) return res.sendStatus(403);
      if (!req.secure || ((post || origin) && origin !== 'https://' + req.get('Host')?.toLowerCase())) return res.sendStatus(403);
      const cookies = (req.get('Cookie') ?? '').split(';').map(c => c.trim()).filter(c => c.startsWith('__Host-dayside_station='));
      const { householdId } = req;
      const verify = () => cookies.length === 1 && registry.verifyStation(cookies[0].slice('__Host-dayside_station='.length), householdId);
      const station = await verify();
      if (station?.kind !== 'device' || !station.id || station.householdId !== req.householdId) return res.sendStatus(401);
      // A screen that may look but not act is told so by the empty role list below, not here.
      const access = hardware.access(station.grants, 'snapshot');
      if (!access || (req.get('X-Dayside-Device') && req.get('X-Dayside-Device') !== 'fleet:' + station.id)) return res.sendStatus(403);
      if (action !== 'history' && Object.keys(req.query).length) return res.sendStatus(400);
      const host = screens?.deviceOf(station.id) ?? station.id;
      const roles = access.recover && recoveryRoles?.[host];
      const identity = s => JSON.stringify([s.householdId, s.id, s.credentialId, s.version, s.bindingRevision]);
      const caller = identity(station);
      const currentAccess = async () => {
        const latest = await verify();
        return latest?.kind === 'device' && identity(latest) === caller && (screens?.deviceOf(latest.id) ?? latest.id) === host
          && hardware.access(latest.grants, action) !== null;
      };
      const { status, body } = hardware.request({
        caller, host, householdId, currentAccess, recoveryRoles: Array.isArray(roles) ? roles : [],
      }, action, post ? req.body : action === 'operation' ? req.params : req.query);
      if (post) logger?.info?.('station.hardware.request', { host, screen: station.id, action, status, id: body?.id });
      if (!body) return res.sendStatus(status);
      if (action === 'snapshot') {
        const tag = 'W/"' + sha256Text(JSON.stringify({ ...body, ageMs: undefined })) + '"';
        res.set('ETag', tag);
        if (req.get('If-None-Match') === tag) return res.status(304).end();
      }
      return res.status(status).json(body);
    }));
    router.get('/hardware', route('', 'snapshot'));
    router.get('/hardware/history', route('/history', 'history'));
    router.get('/hardware/operations/:id', route('/operations/:id', 'operation'));
    router.post('/hardware/check', route('/check', 'check'));
    router.post('/hardware/recover', route('/recover', 'recover'));
  }
  return router;
}

/** `sharedScreen` is the shared-screen policy (areas and their grants), handed in by whoever mounts this. */
/** `ahead`: enforcement is off. Screens can be paired and removed, and no other credential can be managed. */
export function workloadManagementRouter(registry, { sharedScreen, screensFor = () => [], ahead = false, identify = req => req.authIdentity, logger = null } = {}) {
  const router = express.Router();
  const failed = (action, error, data) => logger?.warn?.('access.station.change_failed', { action, ...data, code: error.code ?? null, error: error.message });
  const screen = row => ({ id: row.id, name: row.name ?? row.id });
  const projected = (row, name) => ({ id: row.id, name, paired: Boolean(row.credentialId), credentialId: row.credentialId ?? null,
    version: row.version ?? null, areas: row.credentialId ? sharedScreen.sharedScreenAreas(row.grants) : [] });
  const details = ({ pairing, keyFingerprint, signedIn }) => ({ pairing, keyFingerprint, signedIn });
  // The screens an administrator can pair, and what each may show.
  router.post('/screens', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (identify(req)?.householdId !== req.householdId) return res.sendStatus(403);
    try {
      const known = screensFor(req.householdId).map(screen);
      const rows = await registry.stations({ householdId: req.householdId, ids: known.map(row => row.id) });
      return res.json({ ...(ahead && { ahead }), areas: sharedScreen.SHARED_SCREEN_AREAS, screens: rows.map((row, i) => ({ ...projected(row, known[i].name), ...(row.credentialId && details(row)) })) });
    } catch (error) {
      failed('list', error);
      return res.sendStatus(503);
    }
  });
  for (const [path, method] of [['pair', 'pairStation'], ['areas', 'changeStation']]) {
    router.post('/' + path, async (req, res) => {
      res.set('Cache-Control', 'no-store');
      const { householdId } = req;
      const ctx = identify(req);
      if (!ctx || ctx.householdId !== householdId) return res.sendStatus(403);
      const { screenId, areas, code, expectedVersion } = req.body ?? {};
      const known = screensFor(householdId).map(screen).find(row => row.id === screenId);
      const grants = known && sharedScreen.sharedScreenGrants(known.id, areas);
      if (!grants) return res.sendStatus(400);
      try {
        const { credentialId, version } = await registry[method]({ ctx, householdId, id: known.id, grants, code, expectedVersion });
        return res.json(projected({ id: known.id, credentialId, version, grants }, known.name));
      } catch (error) {
        failed(path, error, { screen: known.id });
        return res.sendStatus(error.code === 'stale_revision' ? 409 : error.code === 'pairing_code_not_found' ? 404 : 403);
      }
    });
  }
  for (const method of ahead ? ['revoke'] : ['issue', 'rotate', 'revoke', 'metadata', 'bindOwner']) {
    router.post('/' + method, async (req, res) => {
      res.set('Cache-Control', 'no-store');
      const { householdId } = req;
      const ctx = identify(req);
      if (!ctx || ctx.householdId !== householdId) return res.sendStatus(403);
      const { credentialId, expectedVersion, expectedBindingRevision, personId } = req.body ?? {};
      try {
        return res.json(await registry[method]({
          householdId, ctx, credentialId, expectedVersion, expectedBindingRevision, personId,
        }));
      } catch (error) {
        failed(method, error, { credentialId });
        return res.sendStatus(error.code === 'stale_revision' ? 409 : 403);
      }
    });
  }
  return router;
}
