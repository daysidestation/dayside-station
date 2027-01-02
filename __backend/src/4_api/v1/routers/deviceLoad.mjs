import { asyncHandler } from '#system/http/middleware/index.mjs';
import { sendInternalError } from '#api/utils/internalError.mjs';
import { buildErrorBody, ERROR_CODES } from '#shared-contracts/media/errors.mjs';
import { validateSessionSnapshot } from '#shared-contracts/media/shapes.mjs';
import { isDisplayPage, parseDisplayRange } from '#shared-contracts/media/commands.mjs';
import { normalizePlaybackQuality } from '#shared-contracts/media/playbackQuality.mjs';

const nonEmpty = value => typeof value === 'string' && value.length > 0;
const badRequest = (res, error) => res.status(400).json(buildErrorBody({ error, code: 'VALIDATION' }));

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

/**
 * The answer to a load that was refused. What the screen takes, and a request that is wrong in itself, are the
 * caller's to change. The house's rules for games (who may start whose, play hours, paid time, supervision) hold in
 * every access mode and answer 409: the caller got through, and this game does not open there for this player now.
 */
const LOAD_REFUSALS = new Map([
  ['UNSUPPORTED', 422], [ERROR_CODES.CONTENT_NOT_FOUND, 422], ['PLAYER_UNKNOWN', 400], ['BAD_START', 400],
  ['SCREEN_UNKNOWN', 400], ['SCREEN_HELD', 409], ['OTHER_SCREEN_ON', 409],
  ['PLAYER_NOT_YOURS', 409], ['GAME_OWNED', 409], ['GAME_OPENING', 409], ['PLAY_TIME_NEEDED', 409], ['NOT_ELIGIBLE', 409], ['OUTSIDE_SCHEDULE', 409], ['SCHEDULE_UNREADABLE', 409],
]);
const refusalStatus = code => LOAD_REFUSALS.get(code) ?? (/^SUPERVISION_/.test(code) ? 409 : 200);

const ofAScreen = new Set(['SCREEN_UNKNOWN', 'SCREEN_HELD', 'OTHER_SCREEN_ON']);

/** Whether a request comes from a person: an app that names its device, a member who signed in, or a known sender. The house's own calls name nobody. */
const sendKindOf = (req, senderId) => (senderId || req.user?.sub || (req.deviceIdSource === 'header' && nonEmpty(req.deviceId)) ? 'person' : 'home-automation');

/**
 * Putting something on a screen: `GET /:deviceId/load` and, for a session handed over, `POST /:deviceId/load`.
 * `senderOf(req)` is the member who asks, on a device of their own (createSenderOf); null when nobody is known.
 */
export function mountDeviceLoad(router, { dispatchService, sessionService, senderOf }) {
  router.get('/:deviceId/load', asyncHandler(async (req, res) => {
    const { deviceId } = req.params; const query = parseLoadQuery(req.query);
    const badPlace = readDisplayPlace(query);
    if (badPlace) return badRequest(res, badPlace);
    // "Replace it?": a caller that sends ifBusy=ask is told what the screen is showing, once, instead of
    // interrupting it; replaceOk=1 is its yes. Neither word reaches the player. Callers that send neither
    // (Home Assistant, scripts, older phones) replace without a word, as before.
    const askIfBusy = query.ifBusy === 'ask'; const replace = query.replaceOk === '1' || query.replaceOk === 'true' || query.replaceOk === true;
    // The screen of a device with several, by its id. It is for the station, not for the player.
    const { screen } = query;
    delete query.ifBusy; delete query.replaceOk; delete query.screen;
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
    const result = await dispatchService.load(deviceId, query, { ...loadOrigin, ...(senderId && { senderId }), sendKind: sendKindOf(req, senderId), ...(screen !== undefined && { screen }),
      // Whose game may be named is asked of whoever is signed in there, or of the house when nobody is.
      ...(query.player !== undefined && { asker: { account: req.user?.sub ?? null, atHome: req.openAtHome === true } }) });
    let status = 200; let extra = null;
    if (result.error === 'Device not found') status = 404;
    else if (result.failedStep === 'prewarm' && result.permanent === true) {
      status = 422; extra = { code: ERROR_CODES.CONTENT_NOT_FOUND };
    }
    else if (result.failedStep === 'load') {
      status = refusalStatus(result.code);
      // The words of a rule for games once more, where an app from before these rules looks for them (ScreenPlayer.sentence).
      if ((status === 400 || status === 409) && nonEmpty(result.error)) extra = { message: result.error };
    }
    return res.status(status).json(extra ? { ...result, ...extra } : result);
  }));

  router.post('/:deviceId/load', asyncHandler(async (req, res) => {
    const { deviceId } = req.params; const body = req.body || {};
    if (body.mode !== 'adopt') return res.status(400).json(buildErrorBody({
      error: 'POST /device/:id/load currently only supports mode: "adopt"', code: 'VALIDATION' }));
    if (!dispatchService.configured()) return sendInternalError(res, buildErrorBody({ error: 'WakeAndLoadService not configured' }));
    const { snapshot, dispatchId, screen } = body;
    if (!nonEmpty(dispatchId)) return res.status(400).json(buildErrorBody({ error: 'dispatchId required (non-empty string)', code: 'VALIDATION' }));
    const validation = validateSessionSnapshot(snapshot);
    if (!validation.valid) return res.status(400).json(buildErrorBody({ error: `Invalid snapshot: ${validation.errors[0]}`,
      code: 'VALIDATION', details: validation.errors }));
    try {
      const cached = await dispatchService.adopt(deviceId, snapshot, dispatchId, { sendKind: sendKindOf(req, senderOf(req)), ...(screen !== undefined && { screen }) });
      const status = cached.kind === 'device_not_found' ? 404 : (cached.kind === 'adopted' ? 200
        : ofAScreen.has(cached.result?.code) ? refusalStatus(cached.result.code) : 502);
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
}
