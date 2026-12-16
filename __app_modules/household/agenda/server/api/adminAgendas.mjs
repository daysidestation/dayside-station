import express from 'express';
import {bodyFields,errorLogFields,found,handler,httpError,installed,precondition,sendRecord,viewerFor} from '#api/utils/participantHttp.mjs';
import {installSeriesCommandRoutes} from './seriesCommands.mjs';
import { COMMANDS_PER_REQUEST_MAX, JOURNAL_PAGE_ENTRIES, PLANNER_COLUMNS_MAX } from './requestPolicy.mjs';

/**
 * The installed household is injected by composition, never supplied by the client.
 * `dataRoot` is 'shadow' only when the server was started on a marked DAYSIDE_DATA_PATH
 * tree (decided at boot); anything else reads as the household's own data.
 */
export function createAdminAgendasRouter({householdId,planning,program,logger,dataRoot='household',seriesCommands=null}={}) {
  const router=express.Router();
  router.use((_req,res,next)=>{res.set("Cache-Control","no-store");next();});
  // Before every /:seriesId route, so "_environment" is never read as a series id.
  // Read-only: the live tests refuse to write unless this answers 'shadow'.
  const environment={dataRoot:dataRoot==='shadow'?'shadow':'household'};
  router.get('/_environment',handler(logger,async(req,res)=>{viewerFor(req,householdId,true);res.json(environment);}));
  // The planner's edits are series commands; the program's own commands are refused (planner_series).
  installSeriesCommandRoutes({router,householdId,commands:seriesCommands,logger});
  installProgramRoutes({router,householdId,program,logger});
  const route=fn=>handler(logger,async(req,res)=>{
    const viewer=viewerFor(req,householdId,true);
    await fn(req,res,installed(planning),viewer);
  });
  const scope=(req)=>({householdId,seriesId:req.params.seriesId});
  router.get('/',route(async(_req,res,service)=>res.json({series:await service.listSeries({householdId})})));
  /** A new series: { title, meeting_day, series_id?, people? } (people as references or people entries). */
  router.post('/',route(async(req,res,service)=>{
    const {title,meeting_day:meetingDay,series_id:seriesId=null,people=[]}=bodyFields(req.body,['title','meeting_day','series_id','people']);
    const result=await service.createSeries({householdId,title,meetingDay,seriesId,people});
    sendRecord(res,result,201);
  }));
  router.get('/:seriesId',route(async(req,res,service)=>sendRecord(res,found(await service.readSeries(scope(req))))));
  /** The series' picture: { image } (a media path or web address), or { image: null } to clear it. */
  router.put('/:seriesId/image',programHandler(logger,async(req,res)=>{
    viewerFor(req,householdId,true);
    const service=installed(planning);
    const expectedEtag=precondition(req);
    const {image}=bodyFields(req.body,['image']);
    if (image===undefined) throw httpError('invalid_request','Picture required',[{field:'image',message:'A media path, a web address or null'}]);
    sendRecord(res,await service.setSeriesImage({...scope(req),expectedEtag,image}));
  }));
  router.post('/:seriesId/archive',route(async(req,res,service)=>{bodyFields(req.body ?? {},[]);const expectedEtag=precondition(req);sendRecord(res,await service.archiveSeries({...scope(req),expectedEtag}));}));
  /** Purge an archived series, named by its exact title: it and its dates are set aside, recoverably, out of the household's series. */
  router.delete('/:seriesId',programHandler(logger,async(req,res)=>{
    viewerFor(req,householdId,true);
    const {confirmTitle}=bodyFields(req.body,['confirmTitle']);
    if (typeof confirmTitle!=='string' || !confirmTitle) throw httpError('invalid_request','Confirmation required',[{field:'confirmTitle',message:'The series title, exactly'}]);
    res.json(await installed(planning).purgeSeries({...scope(req),confirmTitle}));
  }));
  return router;
}

/* ---------- program series: one program, a column per meeting date ---------- */

const DATE = /^\d{4}-\d\d-\d\d$/;
const PROGRAM_STATUS = {
  held_occurrence: 422,
  unknown_row: 422,
  undo_conflict: 409,
  meeting_tonight: 409,
  meeting_not_held: 409,
  meeting_day_too_far: 409,
  same_meeting_day: 422,
  series_archived: 409,
  date_conflict: 409,
  series_not_migrated: 409,
  not_sequenceable: 422,
  not_archived: 409,
  title_mismatch: 422,
  planner_series: 409,
};

/** Program errors whose status the shared participant handler does not know. */
function programHandler(logger, operation) {
  return handler(logger, async (req, res) => {
    try {
      await operation(req, res);
    } catch (error) {
      const status = PROGRAM_STATUS[error.code];
      if (!status) {
        throw error;
      }
      logger?.warn?.('agenda.http.refused', errorLogFields(req, error, { code: error.code, status }));
      const body = { code: error.code, message: error.message };
      res.status(status).json(body);
    }
  });
}

function queryDate(value, field) {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string' || !DATE.test(value)) {
    throw httpError('invalid_request', 'Invalid date', [{ field, message: 'YYYY-MM-DD required' }]);
  }
  return value;
}

function queryCount(value) {
  if (value === undefined) {
    return undefined;
  }
  const count = Number(value);
  if (!Number.isInteger(count) || count < 1 || count > PLANNER_COLUMNS_MAX) {
    throw httpError('invalid_request', 'Invalid count', [{ field: 'count', message: `1 to ${PLANNER_COLUMNS_MAX}` }]);
  }
  return count;
}

function commandList(body) {
  const { commands } = bodyFields(body, ['commands']);
  const valid = Array.isArray(commands)
    && commands.length > 0
    && commands.length <= COMMANDS_PER_REQUEST_MAX
    && commands.every((command) => command && typeof command === 'object' && !Array.isArray(command));
  if (!valid) {
    throw httpError('invalid_request', 'Invalid commands', [{ field: 'commands', message: 'A list of commands' }]);
  }
  return commands;
}

/** `planner_series` (409): the program is computed from the stored series and no longer takes commands. */
function plannerSeries() {
  return Object.assign(new Error('The planner now plans the series: reload the planner'), { code: 'planner_series' });
}

function installProgramRoutes({ router, householdId, program, logger }) {
  const route = (fn) => programHandler(logger, async (req, res) => {
    const viewer = viewerFor(req, householdId, true);
    const scope = { householdId, seriesId: req.params.seriesId };
    await fn({ req, res, service: installed(program), viewer, scope });
  });

  /*
   * A pure read: it writes nothing and takes no lane, so it never waits on a
   * command or delays a launch. A meeting that has passed but that the job has
   * not held yet comes back as a held column with `pendingHold: true`, showing
   * the rows the job will hold for it.
   */
  router.get('/:seriesId/table', route(async ({ req, res, service, scope }) => {
    const from = queryDate(req.query.from, 'from');
    const count = queryCount(req.query.count);
    res.json(await service.table({ ...scope, from, count }));
  }));

  // The program's own commands, their undo and its meeting-day change: the planner sends series commands now.
  router.post('/:seriesId/commands', route(async ({ req }) => {
    commandList(req.body);
    throw plannerSeries();
  }));
  router.post('/:seriesId/commands/:opId/undo', route(async () => {
    throw plannerSeries();
  }));
  router.put('/:seriesId/calendar', route(async () => {
    throw plannerSeries();
  }));

  router.get('/:seriesId/journal', route(async ({ req, res, service, scope }) => {
    const date = queryDate(req.query.date, 'date');
    res.json({ entries: await service.readJournal({ ...scope, date, limit: JOURNAL_PAGE_ENTRIES }) });
  }));

  router.post('/:seriesId/rules/check', route(async ({ req, res, service, scope }) => {
    const { within } = bodyFields(req.body, ['within']);
    if (typeof within !== 'string' || !within.trim()) {
      throw httpError('invalid_request', 'Invalid source', [{ field: 'within', message: 'Content id required' }]);
    }
    res.json(await service.checkSequence({ ...scope, within }));
  }));
}
