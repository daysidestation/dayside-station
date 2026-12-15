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
 * Adding a meeting also needs the held reads from the closed date files
 * (Phase 9): before that a bonus could not count as held, so it is refused
 * `held_reads_legacy` (409). A bonus answers 201 with its occurrence id
 * (`results[0].occurrenceId`), and its list is written at once.
 * No answer carries a file version or revision.
 *
 * What the program still plans (Phase 9): a single command the series would
 * otherwise refuse `planned_in_program` — a meeting date's skip, unskip, move,
 * note, presence or selection, or a series item's title or label — is applied
 * as the program's own command under the same op id (ApplyPlannedInProgram),
 * so the next sync carries it into the series files instead of overwriting it.
 * Its answer says `planned_in: 'program'`; its undo (with no `op_id` in the
 * body) is the program's, as the op `<opId>:undo`. A change of the meeting day
 * is refused `meeting_day_in_planner` (it has its own route).
 *
 * The planner on the series (Phase 10, `planner: series`): every series
 * command is applied straight to the series files, a batch of several
 * included: the series' structure (items, sections, standing people,
 * defaults), a meeting date's facts, and the meeting day (`changeRecurrence`,
 * `restoreRecurrence`; `checkRecurrence` refuses a change the program-shaped
 * readers cannot show yet, and an unskip or undo that would put a meeting back
 * on the old day before the new one starts). A change of meeting day carries
 * the later dates' facts and the items' dates with the day (`carryMeetingDay`,
 * in the same op). Nothing is translated for the program, which is no
 * longer written: the planner's own program bodies, their undo and
 * `PUT /calendar` answer 409 `planner_series`.
 *
 * `POST /settings/planner` to `series` is refused 409 `planner_ui_not_ready`
 * until the planner's own screen sends series commands (`plannerUiReady()`);
 * the rollback to `program` is always open.
 */
import { bodyFields, handler, httpError, installed, viewerFor } from '#api/utils/participantHttp.mjs';

const OP_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const DATE = /^\d{4}-\d\d-\d\d$/;
const MAX_COMMANDS = 200;
const BASES = ['template', 'empty'];
// Refusals that mean "something changed or is taken", not "the request is malformed".
const SETTING_ROLES = new Set(['sysadmin', 'parent']);
const RECURRENCE = new Set(['changeRecurrence', 'restoreRecurrence']);
const CONFLICT = new Set(['date_taken', 'occurrence_closed', 'undo_conflict', 'stale_version', 'already_undone', 'undo_of_undo', 'op_failed', 'undo_incomplete', 'section_not_empty', 'materializer_legacy', 'held_reads_legacy', 'planned_in_program', 'sync_failed', 'program_refused', 'meeting_day_in_planner', 'planner_series', 'meeting_day_not_yet', 'recurrence_since_not_future', 'planner_ui_not_ready', 'date_conflict', 'meeting_tonight', 'restore_recurrence_is_undo']);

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
      res.status(409).json({
        code: error.code, message: error.message,
        ...(error.reason ? { reason: error.reason } : {}),
        ...(error.field ? { errors: [{ field: error.field, message: error.message }] } : {}),
      });
    }
  });
  // Phase 10: the series is the planner's source, and every series command is its own.
  const onSeries = () => active() && typeof commands.planner === 'function' && commands.planner() === 'series';
  // The planner's own commands (no `aggregate`) still go to the program, under either flag.
  const seriesShaped = (body) => Array.isArray(body?.commands) && body.commands.length > 0
    && body.commands.every((command) => typeof command?.aggregate === 'string');
  // At the cutover the program still plans the series; only what a date alone has is changed here.
  const accepted = async (command, scope) => onSeries() || typeof commands?.accepts !== 'function' || commands.accepts(command, scope);
  const refuseUnaccepted = async (list, scope) => {
    for (const command of list) {
      if (!await accepted(command, scope)) {
        throw Object.assign(new Error('Change this in the planner table'), { code: 'planned_in_program' });
      }
    }
  };
  // A date's own change reaches the written lists (the TV) at once, not at the next keep pass.
  const changed = async (scope) => {
    if (typeof commands?.changed === 'function') await commands.changed(scope);
  };

  router.post('/:seriesId/commands', (req, res, next) => (active() && seriesShaped(req.body) ? route(async ({ scope, use, viewer }) => {
    const body = bodyFields(req.body ?? {}, ['op_id', 'commands']);
    const list = commandsOf(body.commands);
    const opId = opIdOf(body.op_id);
    // A recurrence is restored only by an undo (its journaled inverse), never posted: it would skip every check.
    if (list.some((command) => command?.type === 'restoreRecurrence')) {
      throw Object.assign(new Error('A meeting day is put back by undoing its change'), { code: 'restore_recurrence_is_undo', field: 'commands' });
    }
    if (onSeries()) {
      // A retried op replays as it was applied: nothing is checked or carried again.
      const retried = typeof commands.knowsOp === 'function' && await commands.knowsOp(opId);
      if (!retried && typeof commands.checkRecurrence === 'function') await commands.checkRecurrence(list, scope);
      const batch = !retried && typeof commands.carryMeetingDay === 'function' ? await commands.carryMeetingDay(list, scope) : list;
      // A carried meeting day removes the old dates it leaves at their default (only here, under the series planner).
      const removeDefaults = batch.some((command) => RECURRENCE.has(command?.type));
      const result = await use.apply.execute({ ...scope, opId, commands: batch, ...(removeDefaults ? { removeDefaults } : {}) });
      await changed(scope);
      res.json(answer(result));
      return;
    }
    const planned = commands.plannedInProgram;
    if (planned && list.length === 1 && !await accepted(list[0], scope)) {
      const device = req.get('X-Dayside-Client') || null;
      const result = await planned.execute({ ...scope, opId, command: list[0], actor: viewer.participant_id ?? null, device });
      res.json({ ...answer(result), planned_in: 'program' });
      return;
    }
    await refuseUnaccepted(list, scope);
    const result = await use.apply.execute({ ...scope, opId, commands: list });
    await changed(scope);
    res.json(answer(result));
  })(req, res) : next()));

  // An undo is the series' when its journal knows the op; otherwise the program's.
  const seriesOp = async (req) => active() && (typeof commands.knowsOp !== 'function' || await commands.knowsOp(req.params.opId));
  router.post('/:seriesId/commands/:opId/undo', async (req, res, next) => {
    let mine = false;
    try {
      mine = await seriesOp(req);
    } catch (error) {
      return next(error);
    }
    if (mine) return route(undoRoute)(req, res);
    // A command the program planned for the series route (no op id of its own in the body): the program's undo.
    let planned = false;
    try {
      planned = !onSeries() && active() && Boolean(commands.plannedInProgram) && req.body?.op_id === undefined
        && await commands.plannedInProgram.knows({ householdId, seriesId: req.params.seriesId, opId: req.params.opId });
    } catch (error) {
      return next(error);
    }
    return planned ? route(plannedUndoRoute)(req, res) : next();
  });
  async function plannedUndoRoute({ req, res, scope, viewer }) {
    const opId = opIdOf(req.params.opId);
    const device = req.get('X-Dayside-Client') || null;
    const result = await commands.plannedInProgram.undo({ ...scope, opId, actor: viewer.participant_id ?? null, device });
    res.json({ ...answer(result), planned_in: 'program' });
  }
  async function undoRoute({ req, res, scope, use }) {
    bodyFields(req.body ?? {}, ['op_id']);
    let removeDefaults = false;
    if (onSeries() && typeof commands.inverseOf === 'function') {
      const inverses = await commands.inverseOf(req.params.opId);
      if (typeof commands.checkRecurrence === 'function') await commands.checkRecurrence(inverses, scope, { undo: true });
      // The undo of a carried meeting day leaves no planned date files behind.
      removeDefaults = inverses.some((command) => RECURRENCE.has(command?.type));
    }
    const result = await use.undo.execute({ ...scope, opId: opIdOf(req.params.opId), ...(removeDefaults ? { removeDefaults } : {}) });
    await changed(scope);
    res.json(answer(result));
  }

  // Where open dates are read from (Phase 8 rollback, and back), as an admin action, never a hand edit.
  router.post('/settings/materializer', route(async ({ req, res, viewer }) => {
    if (typeof commands?.switchMaterializer?.execute !== 'function') throw httpError('not_found', 'Not available');
    // A household setting: a parent or a sysadmin, never a gaming host.
    const roles = [...(req.roles || []), ...(req.user?.roles || [])].map(String);
    if (!roles.some((role) => SETTING_ROLES.has(role))) throw httpError('authorization_denied', 'A parent or a sysadmin may change this');
    const body = bodyFields(req.body ?? {}, ['materializer']);
    if (!['series', 'legacy'].includes(body.materializer)) {
      throw httpError('invalid_request', 'Invalid materializer', [{ field: 'materializer', message: 'series or legacy' }]);
    }
    res.json(await commands.switchMaterializer.execute({ householdId, to: body.materializer, actor: viewer.participant_id ?? null }));
  }));

  // Where held values, held columns and cursors are read from (Phase 9 held read switch, and its rollback).
  router.post('/settings/held-reads', route(async ({ req, res, viewer }) => {
    if (typeof commands?.switchHeldReads?.execute !== 'function') throw httpError('not_found', 'Not available');
    const roles = [...(req.roles || []), ...(req.user?.roles || [])].map(String);
    if (!roles.some((role) => SETTING_ROLES.has(role))) throw httpError('authorization_denied', 'A parent or a sysadmin may change this');
    const body = bodyFields(req.body ?? {}, ['held_reads']);
    if (!['closed', 'legacy'].includes(body.held_reads)) {
      throw httpError('invalid_request', 'Invalid held reads', [{ field: 'held_reads', message: 'closed or legacy' }]);
    }
    res.json(await commands.switchHeldReads.execute({ householdId, to: body.held_reads, actor: viewer.participant_id ?? null }));
  }));

  // What the planner plans (Phase 10: the series files, or the program), and its rollback, as an admin action.
  router.post('/settings/planner', route(async ({ req, res, viewer }) => {
    if (typeof commands?.switchPlanner?.execute !== 'function') throw httpError('not_found', 'Not available');
    const roles = [...(req.roles || []), ...(req.user?.roles || [])].map(String);
    if (!roles.some((role) => SETTING_ROLES.has(role))) throw httpError('authorization_denied', 'A parent or a sysadmin may change this');
    const body = bodyFields(req.body ?? {}, ['planner']);
    if (!['series', 'program'].includes(body.planner)) {
      throw httpError('invalid_request', 'Invalid planner', [{ field: 'planner', message: 'series or program' }]);
    }
    if (body.planner === 'series' && commands.plannerUiReady?.() !== true) {
      throw Object.assign(new Error('The planner cannot plan the series yet: its screen still sends program changes'), { code: 'planner_ui_not_ready' });
    }
    res.json(await commands.switchPlanner.execute({ householdId, to: body.planner, actor: viewer.participant_id ?? null }));
  }));

  router.post('/:seriesId/occurrences', route(async ({ req, res, scope, use }) => {
    if (!active()) throw Object.assign(new Error('Meetings are still planned in the program'), { code: 'materializer_legacy' });
    if (typeof commands.bonusMeetings === 'function' && commands.bonusMeetings() !== true) {
      throw Object.assign(new Error('Held meetings are still read from the old history'), { code: 'held_reads_legacy' });
    }
    await refuseUnaccepted([{ type: 'addBonus', aggregate: scope.seriesId }], scope);
    const body = bodyFields(req.body ?? {}, ['op_id', 'date', 'basis']);
    if (typeof body.date !== 'string' || !DATE.test(body.date)) throw httpError('invalid_request', 'Invalid date', [{ field: 'date', message: 'YYYY-MM-DD required' }]);
    const basis = body.basis ?? 'template';
    if (!BASES.includes(basis)) throw httpError('invalid_request', 'Invalid basis', [{ field: 'basis', message: BASES.join(' or ') }]);
    const result = await use.apply.execute({ ...scope, opId: opIdOf(body.op_id), commands: [{ type: 'addBonus', date: body.date, basis }] });
    await changed(scope);
    res.status(result.replayed ? 200 : 201).json(answer(result));
  }));
}
