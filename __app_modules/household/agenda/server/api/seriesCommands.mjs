/**
 * The series model's command routes (Phase 8), behind the materializer flag
 * (`agenda.materializer` in the household's agenda config):
 *
 *   POST /:seriesId/commands             {op_id, commands: [{aggregate, type, ...}]}
 *   POST /:seriesId/commands/:opId/undo  (the undo is the op `<opId>:undo`)
 *   POST /:seriesId/occurrences          {op_id, date, basis}  a meeting on a date (a bonus)
 *
 * Each command names its aggregate: `series` or an occurrence id
 * (`<series>/<date>[-<seq>]`; a bare date names that date's meeting). A repeat
 * of an op id replays it. While the flag is `legacy` (the default) the first
 * two fall through to the program routes, and adding a meeting is refused
 * `materializer_legacy` (409): the series files are not yet what screens read.
 * No answer carries a file version or revision.
 */
import { bodyFields, handler, httpError, installed, viewerFor } from '#api/utils/participantHttp.mjs';

const OP_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const DATE = /^\d{4}-\d\d-\d\d$/;
const MAX_COMMANDS = 200;
const BASES = ['template', 'empty'];
// Refusals that mean "something changed or is taken", not "the request is malformed".
const CONFLICT = new Set(['date_taken', 'occurrence_closed', 'undo_conflict', 'stale_version', 'already_undone', 'undo_of_undo', 'op_failed', 'undo_incomplete', 'section_not_empty', 'materializer_legacy']);

/** The materializer in force: `series` only when the flag says so exactly. */
export function materializerOf(config) {
  return config?.materializer === 'series' ? 'series' : 'legacy';
}

function opIdOf(value) {
  if (typeof value !== 'string' || !OP_ID.test(value)) {
    throw httpError('invalid_request', 'Invalid op id', [{ field: 'op_id', message: 'Invalid value' }]);
  }
  return value;
}

function commandsOf(value) {
  const valid = Array.isArray(value) && value.length > 0 && value.length <= MAX_COMMANDS
    && value.every((command) => command && typeof command === 'object' && !Array.isArray(command) && typeof command.type === 'string');
  if (!valid) throw httpError('invalid_request', 'Invalid commands', [{ field: 'commands', message: 'A list of commands' }]);
  return value;
}

/** What an op answers: its id, whether it replayed, and each command's result (minted ids). */
function answer(result) {
  return { op_id: result.opId, replayed: result.replayed === true, results: result.results ?? [] };
}

export function installSeriesCommandRoutes({ router, householdId, commands, logger }) {
  const active = () => Boolean(commands) && commands.materializer() === 'series';
  const route = (fn) => handler(logger, async (req, res) => {
    const viewer = viewerFor(req, householdId, true);
    try {
      await fn({ req, res, viewer, scope: { householdId, seriesId: req.params.seriesId }, use: installed(commands) });
    } catch (error) {
      if (!CONFLICT.has(error.code)) throw error;
      logger?.warn?.('agenda.http.refused', { code: error.code, status: 409, field: error.field ?? null, path: req.baseUrl + req.path });
      res.status(409).json({ code: error.code, message: error.message, ...(error.field ? { errors: [{ field: error.field, message: error.message }] } : {}) });
    }
  });
  const whenSeries = (fn) => (req, res, next) => (active() ? route(fn)(req, res) : next());

  router.post('/:seriesId/commands', whenSeries(async ({ req, res, scope, use }) => {
    const body = bodyFields(req.body ?? {}, ['op_id', 'commands']);
    const result = await use.apply.execute({ ...scope, opId: opIdOf(body.op_id), commands: commandsOf(body.commands) });
    res.json(answer(result));
  }));

  router.post('/:seriesId/commands/:opId/undo', whenSeries(async ({ req, res, scope, use }) => {
    bodyFields(req.body ?? {}, ['op_id']);
    const result = await use.undo.execute({ ...scope, opId: opIdOf(req.params.opId) });
    res.json(answer(result));
  }));

  router.post('/:seriesId/occurrences', route(async ({ req, res, scope, use }) => {
    if (!active()) throw Object.assign(new Error('Meetings are still planned in the program'), { code: 'materializer_legacy' });
    const body = bodyFields(req.body ?? {}, ['op_id', 'date', 'basis']);
    if (typeof body.date !== 'string' || !DATE.test(body.date)) throw httpError('invalid_request', 'Invalid date', [{ field: 'date', message: 'YYYY-MM-DD required' }]);
    const basis = body.basis ?? 'template';
    if (!BASES.includes(basis)) throw httpError('invalid_request', 'Invalid basis', [{ field: 'basis', message: BASES.join(' or ') }]);
    const result = await use.apply.execute({ ...scope, opId: opIdOf(body.op_id), commands: [{ type: 'addBonus', date: body.date, basis }] });
    res.status(result.replayed ? 200 : 201).json(answer(result));
  }));
}
