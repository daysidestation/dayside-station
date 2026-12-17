/**
 * The series model's command routes, the planner's only edits (Phase 10):
 *
 *   POST /:seriesId/commands             {op_id, commands: [{aggregate, type, ...}], said?}
 *   POST /:seriesId/commands/:opId/undo  (the undo is the op `<opId>:undo`)
 *   POST /:seriesId/occurrences          {op_id, date, basis}  a meeting on a date (a bonus)
 *
 * Each command names its aggregate: `series` or an occurrence id
 * (`<series>/<date>[-<seq>]`; a bare date names that date's meeting). A repeat
 * of an op id replays it. Every command is applied straight to the stored
 * series, a batch of several included: the series' structure (items,
 * sections, standing people, defaults), a meeting date's facts, and the
 * meeting day (`changeRecurrence`; `checkRecurrence` refuses a change the
 * program-shaped readers cannot show yet, and an unskip or undo that would
 * put a meeting back on the old day before the new one starts). A change of
 * meeting day carries the later dates' facts and the items' dates with the
 * day (`carryMeetingDay`, in the same op). A body without aggregates (the old
 * program commands) and an undo the series journal does not know fall
 * through to the program routes, which refuse them (`planner_series`). A
 * bonus answers 201 with its occurrence id (`results[0].occurrenceId`). No
 * answer carries a stored version or revision; lists are computed on read, so
 * a change shows on the next read.
 */
import { bodyFields, handler, httpError, installed, viewerFor } from '#api/utils/participantHttp.mjs';
import { COMMANDS_PER_REQUEST_MAX, SAID_BYTES_MAX } from './requestPolicy.mjs';

const OP_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const DATE = /^\d{4}-\d\d-\d\d$/;
const BASES = ['template', 'empty'];
const RECURRENCE = new Set(['changeRecurrence', 'restoreRecurrence']);
// Refusals that mean "something changed or is taken", not "the request is malformed".
const CONFLICT = new Set(['projection_invalid', 'date_taken', 'occurrence_closed', 'undo_conflict', 'stale_version', 'already_undone', 'undo_of_undo', 'op_failed', 'undo_incomplete', 'section_not_empty', 'meeting_day_in_planner', 'planner_series', 'meeting_day_not_yet', 'recurrence_since_not_future', 'date_conflict', 'meeting_tonight', 'restore_recurrence_is_undo']);

function opIdOf(value) {
  if (typeof value !== 'string' || !OP_ID.test(value)) {
    throw httpError('invalid_request', 'Invalid op id', [{ field: 'op_id', message: 'Invalid value' }]);
  }
  return value;
}


/** The planner's own words for an op (display only, journaled beside it), or null. */
function saidOf(value) {
  if (value === undefined || value === null) return null;
  const valid = typeof value === 'object' && !Array.isArray(value) && typeof value.type === 'string' && JSON.stringify(value).length <= SAID_BYTES_MAX;
  if (!valid) throw httpError('invalid_request', 'Invalid description', [{ field: 'said', message: 'A small object with a type' }]);
  return value;
}

/** Who made a change and from where, and the planner's words for it: journaled for "Changes this week". */
function metaOf(req, viewer, said = null) {
  return { actor: viewer.participant_id ?? null, device: req.get('X-Dayside-Client') || null, ...(said ? { said } : {}) };
}

function commandsOf(value) {
  const valid = Array.isArray(value) && value.length > 0 && value.length <= COMMANDS_PER_REQUEST_MAX
    && value.every((command) => command && typeof command === 'object' && !Array.isArray(command) && typeof command.type === 'string');
  if (!valid) throw httpError('invalid_request', 'Invalid commands', [{ field: 'commands', message: 'A list of commands' }]);
  return value;
}

/** What an op answers: its id, whether it replayed, and each command's result (minted ids). */
function answer(result) {
  return { op_id: result.opId, replayed: result.replayed === true, results: result.results ?? [] };
}

export function installSeriesCommandRoutes({ router, householdId, commands, logger, refuseCommand, refuseUndo }) {
  const active = () => Boolean(commands);
  const route = (fn) => handler(logger, async (req, res) => {
    const viewer = viewerFor(req, householdId, true);
    try {
      await fn({ req, res, viewer, scope: { householdId, seriesId: req.params.seriesId }, use: installed(commands) });
    } catch (error) {
      if (!CONFLICT.has(error.code)) throw error;
      logger?.warn?.('agenda.http.refused', { code: error.code, status: 409, field: error.field ?? null, path: req.baseUrl + req.path });
      res.status(409).json({
        code: error.code, message: error.message,
        ...(error.reason ? { reason: error.reason } : {}),
        ...(error.field ? { errors: [{ field: error.field, message: error.message }] } : {}),
      });
    }
  });
  const seriesShaped = (body) => Array.isArray(body?.commands) && body.commands.length > 0
    && body.commands.every((command) => typeof command?.aggregate === 'string');

  router.post('/:seriesId/commands', (req, res, next) => (active() && seriesShaped(req.body) ? route(async ({ scope, use, viewer }) => {
    const body = bodyFields(req.body ?? {}, ['op_id', 'commands', 'said']);
    const list = commandsOf(body.commands);
    const opId = opIdOf(body.op_id);
    // A recurrence is restored only by an undo (its journaled inverse), never posted: it would skip every check.
    if (list.some((command) => command?.type === 'restoreRecurrence')) {
      throw Object.assign(new Error('A meeting day is put back by undoing its change'), { code: 'restore_recurrence_is_undo', field: 'commands' });
    }
    const meta = metaOf(req, viewer, saidOf(body.said));
    // A retried op replays as it was applied: nothing is checked or carried again.
    const retried = typeof commands.knowsOp === 'function' && await commands.knowsOp(opId);
    if (!retried && typeof commands.checkRecurrence === 'function') await commands.checkRecurrence(list, scope);
    const batch = !retried && typeof commands.carryMeetingDay === 'function' ? await commands.carryMeetingDay(list, scope) : list;
    // A carried meeting day removes the old dates it leaves at their default.
    const removeDefaults = batch.some((command) => RECURRENCE.has(command?.type));
    const result = await use.apply.execute({ ...scope, opId, commands: batch, ...(removeDefaults ? { removeDefaults } : {}), meta });
    res.json(answer(result));
  })(req, res) : next()), refuseCommand);

  // An undo is the series' when its journal knows the op; otherwise it falls through (and is refused).
  const seriesOp = async (req) => active() && (typeof commands.knowsOp !== 'function' || await commands.knowsOp(req.params.opId));
  router.post('/:seriesId/commands/:opId/undo', async (req, res, next) => {
    let mine = false;
    try {
      mine = await seriesOp(req);
    } catch (error) {
      return next(error);
    }
    return mine ? route(undoRoute)(req, res) : next();
  }, refuseUndo);
  async function undoRoute({ req, res, scope, use, viewer }) {
    bodyFields(req.body ?? {}, ['op_id']);
    const opId = opIdOf(req.params.opId);
    let removeDefaults = false;
    if (typeof commands.inverseOf === 'function') {
      const inverses = await commands.inverseOf(opId);
      if (typeof commands.checkRecurrence === 'function') await commands.checkRecurrence(inverses, scope, { undo: true });
      // The undo of a carried meeting day leaves no planned occurrences behind.
      removeDefaults = inverses.some((command) => RECURRENCE.has(command?.type));
    }
    const result = await use.undo.execute({ ...scope, opId, ...(removeDefaults ? { removeDefaults } : {}), meta: metaOf(req, viewer) });
    res.json(answer(result));
  }

  router.post('/:seriesId/occurrences', route(async ({ req, res, scope, use }) => {
    const body = bodyFields(req.body ?? {}, ['op_id', 'date', 'basis']);
    if (typeof body.date !== 'string' || !DATE.test(body.date)) throw httpError('invalid_request', 'Invalid date', [{ field: 'date', message: 'YYYY-MM-DD required' }]);
    const basis = body.basis ?? 'template';
    if (!BASES.includes(basis)) throw httpError('invalid_request', 'Invalid basis', [{ field: 'basis', message: BASES.join(' or ') }]);
    const result = await use.apply.execute({ ...scope, opId: opIdOf(body.op_id), commands: [{ type: 'addBonus', date: body.date, basis }] });
    res.status(result.replayed ? 200 : 201).json(answer(result));
  }));
}
