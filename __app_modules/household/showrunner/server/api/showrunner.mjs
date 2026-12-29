/**
 * Showrunner API (mounted at /api/v1/showrunner): an admin runs a live family event
 * from the phone. Every route needs a signed-in person who may run shows (shows.run).
 *
 *   GET  /         { shows, openShowId }
 *   GET  /live     where the open show is, its scenes, rooms and taps on their way
 *   POST /open     { showId, restart? }
 *   POST /end      the show is over: its screens go back to their own
 *   POST /scene    { sceneId, tapId, rooms? }   rooms: where to run it, instead of the file's
 *   POST /trigger  { sceneId, triggerId, tapId }
 *   POST /control  { sceneId, action, value?, tapId }
 *
 * A tap answers once it has settled. A command a screen refused is a 200 with
 * `ok: false` and the reason in words.
 *
 * Reference: __docs/reference/household/showrunner.md
 */
import express from 'express';
import { asyncHandler } from '#system/http/middleware/index.mjs';

const ACTIONS = ['rest', 'title', 'background', 'black', 'pause', 'play', 'volume', 'up', 'down', 'left', 'right', 'select', 'back'];
const isId = (value) => typeof value === 'string' && value.length > 0 && value.length <= 300;

/**
 * @param {object} deps
 * @param {object} deps.service ShowrunnerService
 * @param {(req: object) => { userId: string|null, canRun: boolean }} deps.callerOf who is signed in, and whether they may run a show
 */
export function createShowrunnerRouter({ service, callerOf }) {
  const router = express.Router();
  const bad = (res, error) => res.status(400).json({ error });

  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const caller = callerOf(req);
    if (!caller?.userId) return res.status(401).json({ error: 'Sign in to run a show.' });
    if (!caller.canRun) return res.status(403).json({ error: 'Only an admin can run a show.' });
    req.showOperator = caller.userId;
    req.showGuard = caller.guard;
    return next();
  });

  const answer = (work) => asyncHandler(async (req, res) => {
    try {
      const guard = req.showGuard;
      const action = req.method === 'POST' ? 'showrunner.write' : 'showrunner.read';
      if (guard && (!await guard.authorized(action) || !guard.current())) return res.sendStatus(403);
      const result = await work(req);
      if (guard && (!await guard.authorized(action) || !guard.current())) return res.sendStatus(403);
      return res.json(result);
    } catch (error) {
      if (error?.code === 'showrunner_not_found') return res.status(404).json({ error: error.message });
      throw error;
    }
  });
  const needs = (...names) => (req, res, next) => {
    const missing = names.find((name) => !isId(req.body?.[name]));
    return missing ? bad(res, `${missing} is required.`) : next();
  };

  router.get('/', answer(() => service.list()));
  router.get('/live', answer(() => service.live()));

  router.post('/open', express.json(), needs('showId'), answer((req) => service.open(req.body.showId, { restart: req.body.restart === true, guard: req.showGuard })));
  router.post('/end', answer((req) => service.end(req.showGuard)));
  router.post('/scene', express.json(), needs('sceneId', 'tapId'), (req, res, next) => {
    const { rooms } = req.body;
    const good = rooms === undefined || (Array.isArray(rooms) && rooms.length > 0 && rooms.length <= 20 && rooms.every(isId));
    return good ? next() : bad(res, 'rooms must name at least one room.');
  }, answer((req) => service.startScene({
    sceneId: req.body.sceneId, ...(req.body.rooms ? { rooms: [...new Set(req.body.rooms)] } : {}), tapId: req.body.tapId, operatorId: req.showOperator, guard: req.showGuard,
  })));
  router.post('/trigger', express.json(), needs('sceneId', 'triggerId', 'tapId'), answer((req) => service.fire({
    sceneId: req.body.sceneId, triggerId: req.body.triggerId, tapId: req.body.tapId, operatorId: req.showOperator, guard: req.showGuard,
  })));
  router.post('/control', express.json(), needs('sceneId', 'action', 'tapId'), (req, res, next) => {
    const { action, value } = req.body;
    if (!ACTIONS.includes(action)) return bad(res, 'That is not a control.');
    if (action === 'volume' && !(Number.isFinite(value) && value >= 0 && value <= 100)) return bad(res, 'value must be 0 to 100.');
    return next();
  }, answer((req) => service.control({
    sceneId: req.body.sceneId, action: req.body.action, tapId: req.body.tapId, operatorId: req.showOperator, guard: req.showGuard,
    ...(req.body.action === 'volume' ? { value: Math.round(req.body.value) } : {}),
  })));
  return router;
}
