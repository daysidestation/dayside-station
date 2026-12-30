/**
 * Media house router — screens, routines, how playback started, played
 * earlier and suggestions. Mounted under /api/v1/media beside the media
 * router (see __docs/reference/media/media-app-technical.md §2.5–2.9).
 *
 * Screens (RQ-HOUSE-06/08, RQ-AUTO-02):
 * - GET    /screens                     — { screens, notSeenLately, retired }
 * - POST   /screens                     — add { name, room? }
 * - POST   /screens/announce            — a screen reporting in { id, name?, room? }
 * - GET    /screens/:id                 — one screen + the routines that target it
 * - PATCH  /screens/:id                 — { name?, room?, onCollision?, confirm? }
 * - GET|PUT /screens/rooms/adjacency    — neighbouring rooms { room, neighbours: [room] } (drift warning)
 * - POST   /screens/:id/merge           — { into, confirm } fold this duplicate into another screen
 * - POST   /screens/:id/unmerge         — undo a merge (:id = the merged duplicate)
 * - POST   /screens/:id/retire          — { confirm? }
 * - POST   /screens/:id/restore
 * - GET    /screens/:id/routines        — routines that target the screen
 *
 * Screen playback (RQ-HOUSE-07, RQ-FIND-17):
 * - GET    /started-by                  — how playback started on every screen playing now
 * - GET    /screens/:id/started-by      — how this screen's playback started
 * - GET    /screens/:id/played-earlier  — this screen's plays, newest first (?limit=&before=)
 *
 * Suggestions (RQ-FIND-16):
 * - GET    /suggestions                 — start-page rows (?deviceId=, else the X-Dayside-Device header)
 * - GET    /picks                       — "Something for now": today's picks, each with its reason
 *
 * On display (§2.9c), each answer within the caller's content limits:
 * - GET    /displays                    — one tab: { date, pending, tab, tabs, displays, mayArrange } (?tab=, else the first)
 * - GET    /displays/:id                — one display's titles, a page at a time (?skip=&take=&order=)
 * To arrange it: every answer has a `revision`, and every change names the one it was made from (else 409):
 * - GET    /display-tabs                — all tabs and displays, hidden and out of date too
 * - PUT    /display-tabs                — the whole list of tabs { revision, tabs }
 * - POST   /display-tabs/undo           — undo the change that answered with { revision }
 * - GET    /displays/:id/settings       — one display to arrange (?take=)
 * - GET    /display-lines               — what lines would bring before they are added (?lines=, JSON)
 * - GET    /film-libraries              — the libraries a `films` line can read, with their ratings
 * - POST   /displays                    — a new display { revision, name, … }
 * - PUT    /displays/:id                — change one display { revision, … }
 * - DELETE /displays/:id                — remove it from every tab (?revision=); its query stays
 * The displays "Only for me" of whoever is signed in, on a device of their own (409 for nobody). They stand in the two
 * reads above with `mine: true`, and have the same reads and changes as the household's:
 * - GET|PUT /my-display-tabs, POST /my-display-tabs/undo, GET /my-displays/:id/settings
 * - POST /my-displays, PUT|DELETE /my-displays/:id
 *
 * Routines (RQ-AUTO-02, RQ-AUTO-05):
 * - GET    /routines                    — { routines, sources }
 * - PUT    /routines/catalog            — import { routines, source? } (extracted where the HA config is readable)
 * - GET    /routines/history            — recent routine starts (?limit=&deviceId=&routineId=)
 * - GET    /routines/flags              — routines pointed at screens that are off/unreachable/retired
 *
 * Every route takes the optional `?household=<id>`. Each section answers 501
 * when its service is not wired.
 */
import express from 'express';
import { asyncHandler } from '#system/http/middleware/index.mjs';

const SCREEN_ID = /^(fleet|browser|screen):[A-Za-z0-9._-]{1,96}$/;

const DISPLAY_PAGE_MAX = 200;
const ARRANGE_MAX = 1000;
/** The most ids one read says of whether they are on a display. */
const HAS_MAX = 60;

const ERROR_STATUS = {
  INVALID_NAME: 400,
  INVALID_ROOM: 400,
  INVALID_SCREEN_ID: 400,
  INVALID_MERGE: 400,
  INVALID_ROUTINES: 400,
  SCREEN_NOT_FOUND: 404,
  NAME_TAKEN: 409,
  SCREEN_MERGED: 409,
  ROUTINES_TARGET: 409,
  CONFIRM_REQUIRED: 409,
  NOT_MERGED: 404,
  HOUSEHOLD_NOT_FOUND: 404,
  ORDER_CHANGED: 409,
  INVALID_ARRANGEMENT: 400,
  INVALID_LINE: 400,
  TAB_NOT_FOUND: 404,
  DISPLAY_NOT_FOUND: 404,
  NOTHING_TO_UNDO: 404,
  ARRANGEMENT_CHANGED: 409,
  DISPLAYS_UNREADABLE: 409,
  HALF_SAVED: 500,
  CANNOT_CHECK: 503,
};

function sendDomainError(res, error) {
  const status = ERROR_STATUS[error?.code];
  if (!status) return false;
  res.status(status).json({ error: error.message, code: error.code, ...(error.details || {}) });
  return true;
}

/**
 * @param {Object} config
 * @param {Object} [config.screenRegistry] - ScreenRegistryService
 * @param {Object} [config.routineCatalog] - RoutineCatalogService
 * @param {Object} [config.routineHistory] - RoutineHistoryService
 * @param {Object} [config.screenPlayback] - ScreenPlaybackService
 * @param {Object} [config.suggestions] - MediaSuggestionsService
 * @param {Object} [config.picks] - MediaPicksService
 * @param {Object} [config.displays] - DisplaysService
 * @param {Object} [config.arrangement] - DisplayArrangementService
 * @param {Object} [config.ownArrangement] - DisplayArrangementService for a person's own displays
 * @param {(req: Object) => Promise<boolean>} [config.mayArrange] - whether this caller may use the changes below
 * @param {(req: Object) => Promise<boolean>} [config.mayReadMine] - whether they may read displays of their own
 * @param {(req: Object) => Promise<boolean>} [config.mayArrangeMine] - whether they may change their own
 * @param {(req: Object) => string|null} [config.personOf] - the member who asks, on a device that proves it is them
 * @param {(householdId: string) => boolean} [config.householdExists] - unknown `?household=` → 404
 * @param {Object} [config.logger]
 * @returns {express.Router}
 */
export function createMediaHouseRouter({ screenRegistry = null, routineCatalog = null, routineHistory = null,
  screenPlayback = null, suggestions = null, picks = null, displays = null, arrangement = null, ownArrangement = null, mayArrange = async () => true, personOf = () => null, mayReadMine = async () => true, mayArrangeMine = async () => true, householdExists = null, logger = console } = {}) {
  const router = express.Router();

  // `?household=` must name a household: 404 before any service touches paths.
  router.use((req, res, next) => {
    const household = req.query.household;
    if (household === undefined || !householdExists) return next();
    if (typeof household === 'string' && household && householdExists(household)) return next();
    return res.status(404).json({ error: `Household not found: ${household}`, code: 'HOUSEHOLD_NOT_FOUND' });
  });
  const hid = (req) => (typeof req.query.household === 'string' && req.query.household ? req.query.household : undefined);
  /** The member who asks, in the household they are signed in to; null for nobody, and on a shared screen. */
  const ownPerson = (req) => {
    const person = ownArrangement ? personOf(req) : null;
    return person && person !== 'guest' && (!hid(req) || hid(req) === req.householdId) ? person : null;
  };
  const str = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null);

  const requireService = (service, name) => (req, res, next) => {
    if (service) return next();
    return res.status(501).json({ error: `${name} not configured` });
  };

  /** Run a handler, mapping registry rule violations to 4xx. */
  const guarded = (fn) => asyncHandler(async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (sendDomainError(res, error)) {
        logger.debug?.('media.house.rejected', { path: req.path, code: error.code });
        return;
      }
      throw error;
    }
  });

  // ── Screens ──────────────────────────────────────────────────────────────
  const screens = requireService(screenRegistry, 'Screen registry');

  router.get('/screens', screens, guarded(async (req, res) => {
    res.json(await screenRegistry.list({ householdId: hid(req) }));
  }));

  router.post('/screens', screens, guarded(async (req, res) => {
    const name = str(req.body?.name);
    if (!name) return res.status(400).json({ error: 'name is required', code: 'INVALID_NAME' });
    res.status(201).json(await screenRegistry.add({ householdId: hid(req), name, room: str(req.body?.room) }));
  }));

  // Which rooms neighbour which (the several-screen drift warning). Declared before /screens/:id.
  router.get('/screens/rooms/adjacency', screens, guarded(async (req, res) => {
    res.json({ roomAdjacency: await screenRegistry.roomAdjacency({ householdId: hid(req) }) });
  }));

  router.put('/screens/rooms/adjacency', screens, guarded(async (req, res) => {
    const room = str(req.body?.room);
    if (!room) return res.status(400).json({ error: 'room is required', code: 'INVALID_ROOM' });
    res.json(await screenRegistry.setRoomNeighbours({ householdId: hid(req), room, neighbours: req.body?.neighbours }));
  }));

  router.post('/screens/announce', screens, guarded(async (req, res) => {
    const id = str(req.body?.id) || str(req.get('X-Dayside-Device'));
    if (!id) return res.status(400).json({ error: 'id is required', code: 'INVALID_SCREEN_ID' });
    // `playing` / `previousId` (the browser's old header token) come from the app;
    // an unnamed browser that never played is not registered (`screen: null`).
    res.json({ screen: await screenRegistry.announce({
      householdId: hid(req), id, name: str(req.body?.name), room: str(req.body?.room),
      playing: req.body?.playing === true, previousId: str(req.body?.previousId),
    }) });
  }));

  router.get('/screens/:id', screens, guarded(async (req, res) => {
    const householdId = hid(req);
    const screen = await screenRegistry.get({ householdId, id: req.params.id });
    if (!screen) return res.status(404).json({ error: 'Unknown screen', code: 'SCREEN_NOT_FOUND' });
    res.json({ screen, routines: await screenRegistry.routinesFor({ householdId, id: screen.id }) });
  }));

  router.patch('/screens/:id', screens, guarded(async (req, res) => {
    const householdId = hid(req);
    const body = req.body || {};
    const hasName = body.name !== undefined;
    const hasRoom = body.room !== undefined;
    if (!hasName && !hasRoom) return res.status(400).json({ error: 'name or room is required', code: 'INVALID_NAME' });
    if (body.onCollision !== undefined && !['reject', 'suffix'].includes(body.onCollision)) {
      return res.status(400).json({ error: 'onCollision must be reject or suffix', code: 'INVALID_NAME' });
    }
    let result = null;
    if (hasName) {
      result = await screenRegistry.rename({
        householdId, id: req.params.id, name: body.name, onCollision: body.onCollision ?? 'reject', confirm: body.confirm === true,
      });
    }
    if (hasRoom) {
      const roomResult = await screenRegistry.setRoom({ householdId, id: req.params.id, room: body.room });
      result = { routines: [], ...result, screen: roomResult.screen };
    }
    res.json(result);
  }));

  router.post('/screens/:id/merge', screens, guarded(async (req, res) => {
    const into = str(req.body?.into);
    if (!into) return res.status(400).json({ error: 'into is required', code: 'INVALID_MERGE' });
    res.json(await screenRegistry.merge({ householdId: hid(req), fromId: req.params.id, intoId: into, confirm: req.body?.confirm === true }));
  }));

  router.post('/screens/:id/unmerge', screens, guarded(async (req, res) => {
    res.json(await screenRegistry.unmerge({ householdId: hid(req), id: req.params.id }));
  }));

  router.post('/screens/:id/retire', screens, guarded(async (req, res) => {
    res.json(await screenRegistry.retire({ householdId: hid(req), id: req.params.id, confirm: req.body?.confirm === true }));
  }));

  router.post('/screens/:id/restore', screens, guarded(async (req, res) => {
    res.json(await screenRegistry.restore({ householdId: hid(req), id: req.params.id }));
  }));

  router.get('/screens/:id/routines', screens, guarded(async (req, res) => {
    res.json({ items: await screenRegistry.routinesFor({ householdId: hid(req), id: req.params.id }) });
  }));

  // ── Screen playback ──────────────────────────────────────────────────────
  const playback = requireService(screenPlayback, 'Screen playback');

  router.get('/started-by', playback, guarded(async (req, res) => {
    res.json(await screenPlayback.startedByAll({ householdId: hid(req) }));
  }));

  router.get('/screens/:id/started-by', playback, guarded(async (req, res) => {
    res.json(await screenPlayback.startedBy({ householdId: hid(req), deviceId: req.params.id }));
  }));

  // Played here: the player's plays grouped by show / album / film, newest first (its page's rail).
  router.get('/screens/:id/played-here', playback, guarded(async (req, res) => {
    res.json(await screenPlayback.playedHere({ householdId: hid(req), deviceId: req.params.id, limit: req.query.limit }));
  }));

  router.get('/screens/:id/played-earlier', playback, guarded(async (req, res) => {
    const before = str(req.query.before);
    if (before && !Number.isFinite(Date.parse(before))) {
      return res.status(400).json({ error: 'before must be an ISO-8601 timestamp', code: 'INVALID_QUERY' });
    }
    res.json(await screenPlayback.playedEarlier({ householdId: hid(req), deviceId: req.params.id, limit: req.query.limit, before }));
  }));

  // ── Suggestions ──────────────────────────────────────────────────────────
  router.get('/suggestions', requireService(suggestions, 'Suggestions'), guarded(async (req, res) => {
    const deviceId = str(req.query.deviceId) || str(req.get('X-Dayside-Device'));
    if (deviceId && !SCREEN_ID.test(deviceId)) {
      return res.status(400).json({ error: 'deviceId must be a screen id (fleet:|browser:|screen:)', code: 'INVALID_SCREEN_ID' });
    }
    res.json(await suggestions.suggest({ householdId: hid(req), deviceId }));
  }));

  // ── Something for now ────────────────────────────────────────────────────
  router.get('/picks', requireService(picks, 'Picks'), guarded(async (req, res) => {
    res.json(await picks.picks({ householdId: hid(req) }));
  }));

  // ── On display ───────────────────────────────────────────────────────────
  const onDisplay = requireService(displays, 'Displays');

  /** Whose own displays stand beside the household's in an answer; null for who may not read any, whose answer is the household's. */
  const readerOf = async (req) => {
    const person = ownPerson(req);
    return person && await mayReadMine(req) ? person : null;
  };

  router.get('/displays', onDisplay, guarded(async (req, res) => {
    const person = await readerOf(req);
    const page = await displays.page({ householdId: hid(req), person, tab: str(req.query.tab) });
    if (person) res.set('Cache-Control', 'private, no-store');
    res.json({ ...page, mayArrange: arrangement ? await mayArrange(req) : false, ...(person && { mayArrangeMine: await mayArrangeMine(req) }) });
  }));

  router.get('/displays/:id', onDisplay, guarded(async (req, res) => {
    const { skip = '0', take = '60' } = req.query;
    if (![skip, take].every((value) => /^\d{1,6}$/.test(value)) || Number(take) < 1 || Number(take) > DISPLAY_PAGE_MAX) {
      return res.status(400).json({ error: `skip must be 0 or more and take 1 to ${DISPLAY_PAGE_MAX}`, code: 'INVALID_PAGE' });
    }
    const person = await readerOf(req);
    if (person) res.set('Cache-Control', 'private, no-store');
    const display = await displays.display({ householdId: hid(req), person, id: req.params.id, skip: Number(skip), take: Number(take), order: str(req.query.order) });
    // The same for one that does not exist, one with nothing for this caller and one that is somebody else's.
    if (!display) return res.status(404).json({ error: 'Nothing on display under this name', code: 'DISPLAY_NOT_FOUND' });
    res.json(display);
  }));

  const arranging = requireService(arrangement, 'Arranging');
  const bodyOf = (req) => (req.body !== null && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {});
  // Only what may be set is passed on by name: whose it is, `take` and the household are not the body's to say.
  const settingsOf = ({ householdId: _household, person: _person, take: _take, id: _id, ...changes }) => changes;

  /** The same reads and changes for the household's displays and for a person's own. `whose(req)`: the household, and the person of their own. */
  const arrangeAt = ({ tabs, displays: at, service, first, whose }) => {
    router.get(tabs, ...first, guarded(async (req, res) => {
      res.json(await service.arrangement({ ...whose(req), title: str(req.query.title) || null }));
    }));

    router.put(tabs, ...first, guarded(async (req, res) => {
      const { revision, tabs: list } = bodyOf(req);
      res.json(await service.saveTabs({ ...whose(req), revision, tabs: list }));
    }));

    router.post(`${tabs}/undo`, ...first, guarded(async (req, res) => {
      res.json(await service.undo({ ...whose(req), revision: bodyOf(req).revision }));
    }));

    router.get(`${at}/:id/settings`, ...first, guarded(async (req, res) => {
      const { take = '60' } = req.query;
      if (!/^\d{1,4}$/.test(take) || Number(take) < 1 || Number(take) > ARRANGE_MAX) {
        return res.status(400).json({ error: `take must be 1 to ${ARRANGE_MAX}`, code: 'INVALID_PAGE' });
      }
      let has = null;
      if (req.query.has !== undefined) {
        try { has = JSON.parse(str(req.query.has)); } catch { /* refused below: no list */ }
        if (!Array.isArray(has) || !has.length || has.length > HAS_MAX || has.some((one) => typeof one !== 'string' || !one)) {
          return res.status(400).json({ error: `has must be a list of 1 to ${HAS_MAX} ids`, code: 'INVALID_PAGE' });
        }
      }
      const display = await service.display({ ...whose(req), id: req.params.id, take: Number(take), has });
      if (!display) return res.status(404).json({ error: 'Nothing on display under this name', code: 'DISPLAY_NOT_FOUND' });
      res.json(display);
    }));

    router.post(at, ...first, guarded(async (req, res) => {
      res.status(201).json(await service.makeDisplay({ ...settingsOf(bodyOf(req)), ...whose(req) }));
    }));

    router.put(`${at}/:id`, ...first, guarded(async (req, res) => {
      res.json(await service.saveDisplay({ ...settingsOf(bodyOf(req)), ...whose(req), id: req.params.id }));
    }));

    router.delete(`${at}/:id`, ...first, guarded(async (req, res) => {
      res.json(await service.removeDisplay({ ...whose(req), id: req.params.id, revision: str(req.query.revision) }));
    }));
  };

  arrangeAt({ tabs: '/display-tabs', displays: '/displays', service: arrangement, first: [arranging], whose: (req) => ({ householdId: hid(req) }) });

  // A person's own, for whoever the caller proved to be: never one the address or the body names.
  const somebody = (req, res, next) => {
    if (!ownPerson(req)) return res.status(409).json({ error: 'Sign in on a phone or computer of your own for this', code: 'NOBODY_SIGNED_IN' });
    res.set('Cache-Control', 'private, no-store');
    return next();
  };
  arrangeAt({
    tabs: '/my-display-tabs', displays: '/my-displays', service: ownArrangement, first: [requireService(ownArrangement, 'Arranging'), somebody],
    whose: (req) => ({ householdId: hid(req), person: ownPerson(req) }),
  });

  router.get('/display-lines', arranging, guarded(async (req, res) => {
    let lines = null;
    try { lines = JSON.parse(str(req.query.lines)); } catch { /* refused below: no list */ }
    res.json(await arrangement.tryLines(lines));
  }));

  router.get('/film-libraries', arranging, guarded(async (req, res) => {
    res.json(await arrangement.filmLibraries());
  }));

  // ── Routines ─────────────────────────────────────────────────────────────
  const catalog = requireService(routineCatalog, 'Routine catalog');
  const history = requireService(routineHistory, 'Routine history');

  router.get('/routines', catalog, guarded(async (req, res) => {
    res.json(await routineCatalog.listForCaller({ householdId: hid(req) }));
  }));

  router.put('/routines/catalog', catalog, guarded(async (req, res) => {
    const body = req.body || {};
    if (!Array.isArray(body.routines)) {
      return res.status(400).json({ error: 'routines (array) is required; push extracted routines, not a config', code: 'INVALID_ROUTINES' });
    }
    res.json(await routineCatalog.importSnapshot({ householdId: hid(req), routines: body.routines, source: str(body.source) || 'import' }));
  }));

  router.get('/routines/history', history, guarded(async (req, res) => {
    res.json(await routineHistory.list({
      householdId: hid(req), limit: req.query.limit, deviceId: str(req.query.deviceId), routineId: str(req.query.routineId),
    }));
  }));

  router.get('/routines/flags', history, guarded(async (req, res) => {
    res.json(await routineHistory.flags({ householdId: hid(req) }));
  }));

  return router;
}

export default createMediaHouseRouter;
