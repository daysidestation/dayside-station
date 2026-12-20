import {completionRecorder} from './adapters/CompletionRecorder.mjs';
import {createDatedSubstitution} from './application/usecases/DatedSubstitution.mjs';
import path from 'node:path';
import {AgendaPlanningService, AgendaParticipantContextProvider, AgendaLaunchRefCodec, createAdminAgendasRouter} from './agenda.mjs';
import {AgendaContentAdapter, AgendaMenuProjector} from './content.mjs';
import {ResolveLaunchSource} from './application/usecases/ResolveLaunchSource.mjs';
import {WrittenListItems} from './application/launchEntries.mjs';
import {ConsumerRegistryItemTypes} from './adapters/itemTypes/ConsumerRegistryItemTypes.mjs';
import {PeopleDirectoryParticipants} from './adapters/launchSource/PeopleDirectoryParticipants.mjs';
import {LAUNCH_ACTIONS, LaunchActivity, MemoryLaunchRepository} from '../../../../__capabilities/content-catalog/server/participant-launch.mjs';
import {OccurrenceLists} from './application/OccurrenceLists.mjs';
import {AgendaProgramService} from './application/AgendaProgramService.mjs';
import {ProgramJobs} from './application/ProgramJobs.mjs';
import {PersonReferences} from './application/PersonReferences.mjs';
import {RunHousekeeping} from './application/usecases/RunHousekeeping.mjs';
import {YamlAgendaHousekeeping} from './adapters/housekeeping/YamlAgendaHousekeeping.mjs';
import {housekeepingSteps} from './adapters/housekeeping/steps/index.mjs';
import {YamlOccurrenceRepository} from './adapters/yaml/YamlOccurrenceRepository.mjs';
import {WrittenListSchedule} from './adapters/writtenList/WrittenListSchedule.mjs';
import {WrittenListContents, WrittenListPresentation} from './adapters/writtenList/WrittenListContents.mjs';
import {WrittenListProvenance} from './adapters/writtenList/WrittenListProvenance.mjs';
import {LaunchContextActivity} from './adapters/launchActivity/LaunchContextActivity.mjs';
import {DescribeLaunchLifetime} from './application/usecases/DescribeLaunchLifetime.mjs';
import {SeriesSerialization} from './application/SeriesSerialization.mjs';
import {CloseDueOccurrences} from './application/usecases/CloseDueOccurrences.mjs';
import {MarkOccurrenceLaunched} from './application/usecases/MarkOccurrenceLaunched.mjs';
import {SeriesColumns} from './application/usecases/SeriesColumns.mjs';
import {changeEntries} from './application/dateChangeEntries.mjs';
import {meetingDayCarry} from './application/meetingDayCarry.mjs';
import {SeriesProgramView} from './application/SeriesProgramView.mjs';
import {meetingDayCheck} from './application/meetingDayCheck.mjs';
import {HeldStateReader} from './application/heldState.mjs';
import {YamlSeriesRepository} from './adapters/yaml/YamlSeriesRepository.mjs';
import {YamlJournal} from './adapters/yaml/YamlJournal.mjs';
import {ApplyCommands} from './application/usecases/ApplyCommands.mjs';
import {Undo} from './application/usecases/Undo.mjs';

/**
 * The household's agendas directory: the folder the config path resolver
 * places the agenda's own settings in (the household config registry's
 * `agenda` entry). Resolved once per household; the adapters keep every file
 * of the agenda under it.
 */
function agendasDirectory(configService) {
  const resolved = new Map();
  return (householdId) => {
    if (!resolved.has(householdId)) {
      const settings = configService.getHouseholdAppConfigPath(householdId, 'agenda');
      if (!settings) throw new Error(`No agenda settings path for household ${householdId}`);
      resolved.set(householdId, path.dirname(settings));
    }
    return resolved.get(householdId);
  };
}

/** Used when the caller wires no content sequences: every `next` source is refused. */
const noSequences = {
  async sequence() {
    throw Object.assign(new Error("This can't be played in order"), {code: 'not_sequenceable'});
  },
};

/**
 * The series model's reads: the program shape and each meeting's list,
 * computed from the series files on every read (Phase 10: nothing is written).
 */
function createProgramRuntime({
  peopleDirectory, sequenceSource, clock, logger, playability, scheduler, listCodec = null,
  seriesModel, occurrences, parametersOf = null, settingsOf = null, consumerOf = null, journal = null,
}) {
  if (!sequenceSource) {
    logger.warn?.('agenda.program.no_sequence_source', {reason: 'every "next" row will show as not playable'});
  }
  const store = new SeriesProgramView({series: seriesModel, occurrences, parametersOf, settingsOf, consumerOf, logger});
  const seriesColumns = new SeriesColumns({series: seriesModel, occurrences, logger});
  const heldState = new HeldStateReader({repository: occurrences, logger});
  const lists = new OccurrenceLists({store, directory: peopleDirectory, sequenceSource: sequenceSource || noSequences, occurrences, seriesColumns, heldState, provenance: new WrittenListProvenance(), listCodec, clock, logger});
  const dateChanges = journal ? async (ids) => {
    const aggregate = await seriesModel.get(ids);
    const rows = new Map(Object.entries(aggregate.itemAliases ?? {}).map(([rowId, slug]) => [slug, rowId]));
    return changeEntries(await journal.dateChanges(ids), (itemId) => rows.get(itemId) ?? null);
  } : null;
  // The table marks content a source says is gone (cannot_play); the check's read deadline runs on the application scheduler.
  const after = scheduler ? (ms, task) => scheduler.after(ms, task) : null;
  // The series item each planner row is: a row the series renamed is its alias; any other row is its own id.
  const itemIds = async (ids) => {
    if (!(await seriesModel.exists(ids))) return {};
    const aggregate = await seriesModel.get(ids);
    return Object.fromEntries(Object.keys(aggregate.itemAliases ?? {}).map((rowId) => [rowId, aggregate.canonicalItemId(rowId)]));
  };
  const service = new AgendaProgramService({store, lists, heldState, clock, logger, playability, after, dateChanges, itemIds});
  return {store, view: store, lists, service, heldState};
}

/**
 * The background jobs (housekeeping, resuming interrupted ops, closing passed
 * dates), started only when `enabled` (the household's `agenda.program_jobs`),
 * so a dev backend on a shared data tree writes nothing in the background.
 * Returns { booted, stop } or null.
 */
function startProgramJobs({enabled, scheduler, householdId, programRuntime, playability, clock, logger, agendasDir, householdDir, itemTypes, itemTypeFiles, closing, resumeCommands, seriesModel, serialization}) {
  if (enabled !== true || !scheduler) {
    logger.info?.('agenda.program.jobs_off', {reason: enabled === true ? 'no scheduler' : 'program_jobs is not on'});
    return null;
  }
  // Housekeeping changes live data, so it runs only where the jobs run.
  const housekeeping = new RunHousekeeping({
    housekeeping: new YamlAgendaHousekeeping({
      agendasDir, householdDir, steps: housekeepingSteps, clock, logger, itemTypes, itemTypeFiles,
      // The options step saves a series file under the lock the planner's saves take.
      seriesModel, serialization,
    }),
    logger,
  });
  const jobs = new ProgramJobs({
    householdId,
    store: programRuntime.store,
    lists: programRuntime.lists,
    clock,
    logger,
    playability,
    housekeeping,
    closing,
    // At boot, before closing, every interrupted series-model op is finished (or ended failed).
    resumeCommands,
  });
  return jobs.start({scheduler});
}

/**
 * Assemble the Agenda-owned parts; the shared launch service is installed by
 * the caller. `listCodec` reads each computed list the way a stored one was read.
 */
export function createAgendaRuntime({
  configService, peopleDirectory, listCodec, listProjector, consumerRegistry, gaming, logger,
  clock = () => new Date(), sequenceSource,
  scheduler = null, programJobs = false, playability = null, dataRoot = 'household',
  // The item types' answers a housekeeping step asks (the composition root supplies them).
  housekeepingItemTypes = null,
  // The item types' files a housekeeping step may migrate, as their owners lay them out (IItemTypeFiles).
  housekeepingFiles = null,
  // The launch context's repository (ILaunchRepository), built by the composition root; launches are kept in memory without one.
  launches = null,
}) {
  if (!configService || !peopleDirectory || !listCodec || !listProjector || !consumerRegistry || !gaming?.resolveTarget || !gaming?.resolveItemImage || !logger) throw Error('Agenda runtime dependencies required');
  const householdId=configService.getDefaultHouseholdId();
  const householdDir=id=>configService.getHouseholdPath('',id);
  const agendasDir=agendasDirectory(configService);
  // Each meeting's own date file: planned, launched, then closed held, skipped or lapsed.
  const occurrences = new YamlOccurrenceRepository({agendasDir});
  const serialization = new SeriesSerialization();
  // The series model: one file per series, the op journal and the commands over them.
  const seriesModel = new YamlSeriesRepository({agendasDir});
  const journal = new YamlJournal({agendasDir, householdId, clock, logger});
  const catalog = new ConsumerRegistryItemTypes({registry: consumerRegistry});
  const programRuntime = createProgramRuntime({
    listCodec,
    peopleDirectory, sequenceSource, clock, logger, playability, scheduler, occurrences, seriesModel, journal,
    parametersOf: (input) => catalog.legacyParameters(input), settingsOf: (input) => catalog.legacySettings(input), consumerOf: (itemType) => catalog.consumerOf(itemType),
  });
  // An op the planner could not show is refused before it is written.
  const applyCommands = new ApplyCommands({series: seriesModel, occurrences, journal, clock, serialization, logger, beforeCommit: (input) => programRuntime.view.checkPending(input)});
  const seriesCommands = {
    apply: applyCommands,
    undo: new Undo({series: seriesModel, occurrences, journal, serialization, applyCommands}),
    // A change of meeting day the program-shaped readers cannot show yet is refused.
    checkRecurrence: meetingDayCheck({series: seriesModel, occurrences, clock}),
    // A new meeting day carries the later dates' facts and the items' dates with it, in the same op.
    carryMeetingDay: meetingDayCarry({series: seriesModel, occurrences, clock}),
    // An undo's inverses, checked like a change before the undo runs.
    inverseOf: (opId) => journal.inverseOf(opId),
    knowsOp: async (opId) => (await journal.find(opId)).length > 0,
  };
  const markLaunched = new MarkOccurrenceLaunched({occurrences, clock, logger, serialization});
  // Launches live in the launch context's repository (Phase 9); the composition root places it.
  if (!launches) logger.warn?.('agenda.launch.runtime_dir_unavailable', {reason: 'no launch repository injected; launches are kept in memory'});
  const launchRepository = launches ?? new MemoryLaunchRepository();
  const launchActivity = new LaunchContextActivity({activity: new LaunchActivity({repository: launchRepository, clock})});
  const schedule = new WrittenListSchedule({store: programRuntime.store});
  const resumeAcross = async ({householdId: id, seriesId}) => {
    if (!await seriesModel.exists({householdId: id, seriesId})) return false;
    return (await seriesModel.get({householdId: id, seriesId})).resumeAcrossOccurrences === true;
  };
  const launchLifetime = new DescribeLaunchLifetime({occurrences, schedule, resumeAcross});
  // A ref names only actions a launch takes: every row launches (a plain row passes its action through).
  const codec=new AgendaLaunchRefCodec({actions: () => LAUNCH_ACTIONS});
  const authorized=viewer=>Boolean(viewer?.participant_id && viewer.householdId===householdId);
  const authorizeHost = async ({householdId: id, viewer}) => id === householdId && authorized(viewer);
  const launchSource = new ResolveLaunchSource({
    items: new WrittenListItems({repository: programRuntime.lists, programs: programRuntime.service, occurrences}),
    catalog,
    directory: new PeopleDirectoryParticipants({directory: peopleDirectory}),
    resolveTarget: gaming.resolveTarget,
    authorize: authorizeHost,
    logger,
  });
  const contextProvider = new AgendaParticipantContextProvider({
    repository: programRuntime.lists,
    codec,
    directory: peopleDirectory,
    authorize: authorizeHost,
    launchSource,
    // The launch context's ItemLaunched (a plain row or a ready launch) marks the date launched.
    onLaunched: (input) => markLaunched.execute(input),
    // Retention (H10) and resume across occurrences, asked by the launch context.
    lifetime: (input) => launchLifetime.execute(input),
    resumeAcross,
  });
  const planning=new AgendaPlanningService({series:seriesModel,clock,logger,householdTimezone:configService.getHouseholdTimezone?.(householdId)});
  const projector=new AgendaMenuProjector({listProjector,codec,resolveTarget:gaming.resolveTarget,catalog,logger});
  const programs={store:programRuntime.store,service:programRuntime.service};
  const resolveHousehold = async ({viewer}) => {
    if (!authorized(viewer)) throw Object.assign(Error('Agenda authority required'), {code: 'authorization_denied'});
    return householdId;
  };
  const contentAdapter = new AgendaContentAdapter({lists: programRuntime.lists, projector, clock, programs, logger, resolveHousehold, householdId});
  const closing = new CloseDueOccurrences({
    schedule,
    occurrences,
    launchActivity,
    contents: new WrittenListContents({lists: programRuntime.lists, logger}),
    presentation: new WrittenListPresentation(),
    directory: new PeopleDirectoryParticipants({directory: peopleDirectory}),
    clock,
    events: {publish: (event) => logger.info?.('agenda.event.published', event)},
    logger,
    serialization,
  });
  const jobs = startProgramJobs({
    enabled: programJobs,
    closing,
    scheduler,
    householdId,
    programRuntime,
    playability,
    clock,
    logger,
    agendasDir,
    householdDir,
    itemTypes: housekeepingItemTypes,
    itemTypeFiles: housekeepingFiles,
    seriesModel,
    serialization,
    resumeCommands: (ids) => applyCommands.resume(ids),
  });
  programRuntime.jobs = jobs;
  // The job's close, for the launch rehearsal and the gate simulation.
  programRuntime.closing = closing;
  programRuntime.occurrences = occurrences;
  // Identity asks this before purging a guest; identity never imports Agenda.
  const references = new PersonReferences({store: programRuntime.store});
  const personReferences = ({householdId: id, person}) => references.find({householdId: id, person});
  const substitute = createDatedSubstitution({codec, householdId, applyCommands});
  const complete=completionRecorder({codec,householdId,agendasDir});
  return {complete,substitute,personReferences,adminRouter:createAdminAgendasRouter({householdId,planning,program:programRuntime.service,logger,dataRoot,seriesCommands}),program:programRuntime,contentAdapter,contextProvider,launchRepository};
}


export {createContentPlayability} from './adapters/ContentPlayability.mjs';
