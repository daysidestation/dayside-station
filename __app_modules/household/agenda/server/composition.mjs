import {AgendaMigration} from './application/AgendaMigration.mjs';
import {AgendaMigrationStore} from './adapters/AgendaMigrationStore.mjs';
import {createAgendaMigrationRouter} from './api/agendaMigration.mjs';
import {AgendaPlanningService, AgendaParticipantContextProvider, createAgendaActivityValidator, AgendaLaunchRefCodec, YamlAgendaRepository, createAdminAgendasRouter} from './agenda.mjs';
import {AgendaContentAdapter, AgendaMenuProjector} from './content.mjs';
import {ResolveLaunchSource} from './application/usecases/ResolveLaunchSource.mjs';
import {WrittenListItems} from './application/launchEntries.mjs';
import {ConsumerRegistryItemTypes} from './adapters/itemTypes/ConsumerRegistryItemTypes.mjs';
import {PeopleDirectoryParticipants} from './adapters/launchSource/PeopleDirectoryParticipants.mjs';
import {AgendaResourceAliases} from './AgendaResourceAliases.mjs';
import {LAUNCH_ACTIONS, ParticipantSetupResolver, LaunchActivity, MemoryLaunchRepository, DEFAULT_LAUNCH_RETENTION_MIN_HOURS} from '../../../../__capabilities/content-catalog/server/participant-launch.mjs';
import {RuntimeLaunchRepository} from '../../../../__capabilities/content-catalog/server/adapters/persistence/RuntimeLaunchRepository.mjs';
import {sharedAgendaWriteLanes} from './adapters/AgendaWriteLanes.mjs';
import {YamlProgramStore} from './adapters/YamlProgramStore.mjs';
import {OccurrenceWriter, contentDigest} from './application/OccurrenceWriter.mjs';
import {AgendaProgramService} from './application/AgendaProgramService.mjs';
import {ProgramMigration} from './application/ProgramMigration.mjs';
import {ProgramJobs} from './application/ProgramJobs.mjs';
import {PersonReferences} from './application/PersonReferences.mjs';
import {RunHousekeeping} from './application/usecases/RunHousekeeping.mjs';
import {YamlAgendaHousekeeping} from './adapters/housekeeping/YamlAgendaHousekeeping.mjs';
import {housekeepingSteps} from './adapters/housekeeping/steps/index.mjs';
import backfillClosedOccurrences from './adapters/housekeeping/steps/2026-12-15-backfill-closed-occurrences.mjs';
import {DirectoryGuests} from './adapters/housekeeping/DirectoryGuests.mjs';
import {YamlOccurrenceRepository} from './adapters/yaml/YamlOccurrenceRepository.mjs';
import {WrittenListSchedule} from './adapters/writtenList/WrittenListSchedule.mjs';
import {WrittenListContents, WrittenListPresentation} from './adapters/writtenList/WrittenListContents.mjs';
import {LaunchContextActivity} from './adapters/launchActivity/LaunchContextActivity.mjs';
import {DescribeLaunchLifetime} from './application/usecases/DescribeLaunchLifetime.mjs';
import {SeriesSerialization} from './application/SeriesSerialization.mjs';
import {CloseDueOccurrences} from './application/usecases/CloseDueOccurrences.mjs';
import {MarkOccurrenceLaunched} from './application/usecases/MarkOccurrenceLaunched.mjs';
import {CompareHeldValues} from './application/usecases/CompareHeldValues.mjs';
import {CompareOccurrences} from './application/usecases/CompareOccurrences.mjs';
import {SeriesColumns} from './application/usecases/SeriesColumns.mjs';
import {dateChangeEntry} from './application/dateChangeEntries.mjs';
import {dateOwnCommandCheck} from './application/dateOwnCommands.mjs';
import {SwitchMaterializer} from './application/usecases/SwitchMaterializer.mjs';
import {SyncSeriesFromProgram, SeriesSyncState} from './application/usecases/SyncSeriesFromProgram.mjs';
import {YamlSeriesRepository} from './adapters/yaml/YamlSeriesRepository.mjs';
import {YamlJournal} from './adapters/yaml/YamlJournal.mjs';
import {ApplyCommands} from './application/usecases/ApplyCommands.mjs';
import {Undo} from './application/usecases/Undo.mjs';
import {YamlAgendaSettings} from './adapters/yaml/YamlAgendaSettings.mjs';

/** Where launch records live when the household names no folder: under the machine's runtime cache (the container temp dir). */
const DEFAULT_LAUNCH_RUNTIME_DIR = 'agenda-launches';
const HOUR_MS = 60 * 60 * 1000;
const RELATIVE_DIR = /^[A-Za-z0-9][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9][A-Za-z0-9_.-]*)*$/;

/**
 * The launch context's repository for this household (Phase 9, owner decision 9). Its root comes
 * from config through the path resolver: `agenda.launch_runtime_dir` (a relative folder, default
 * `agenda-launches`) under `configService.getRuntimeCachePath`, the machine-local temp space, so
 * launch records are lost on redeploy by design. `agenda.launch_retention_min_hours` is the
 * retention minimum (H10). A config service with no runtime cache path (a test double) keeps
 * launches in memory and says so.
 * Returns `{repository, root, retentionMinimumMs}`.
 */
export function createAgendaLaunchRepository({configService, householdId = configService.getDefaultHouseholdId(), logger = console}) {
  const settings = configService.getHouseholdAppConfig?.(householdId, 'agenda') ?? {};
  const hours = Number(settings.launch_retention_min_hours);
  const retentionMinimumMs = (Number.isFinite(hours) && hours >= 0 ? hours : DEFAULT_LAUNCH_RETENTION_MIN_HOURS) * HOUR_MS;
  let folder = settings.launch_runtime_dir ?? DEFAULT_LAUNCH_RUNTIME_DIR;
  if (typeof folder !== 'string' || !RELATIVE_DIR.test(folder) || folder.split('/').includes('..')) {
    logger.warn?.('agenda.launch.runtime_dir_refused', {value: typeof folder === 'string' ? folder.slice(0, 64) : typeof folder, reason: 'must be a relative folder'});
    folder = DEFAULT_LAUNCH_RUNTIME_DIR;
  }
  if (typeof configService.getRuntimeCachePath !== 'function') {
    logger.warn?.('agenda.launch.runtime_dir_unavailable', {reason: 'no runtime cache path; launches are kept in memory'});
    return {repository: new MemoryLaunchRepository(), root: null, retentionMinimumMs};
  }
  const root = configService.getRuntimeCachePath(folder, householdId);
  return {repository: new RuntimeLaunchRepository({root, logger}), root, retentionMinimumMs};
}

/** Used when the caller wires no content sequences: every `next` source is refused. */
const noSequences = {
  async sequence() {
    throw Object.assign(new Error("This can't be played in order"), {code: 'not_sequenceable'});
  },
};

/** The program model: one authored program per series, lists written per meeting date. */
function createProgramRuntime({
  pathForHousehold, peopleDirectory, sequenceSource, clock, logger, ownership, playability, scheduler,
  seriesRepository, occurrences, timezone, seriesModel = null, materializer = () => 'legacy', parametersOf = null, journal = null, serialization = null,
}) {
  if (!sequenceSource) {
    logger.warn?.('agenda.program.no_sequence_source', {reason: 'every "next" row will show as not playable'});
  }
  const store = new YamlProgramStore({
    pathForHousehold,
    lanes: sharedAgendaWriteLanes,
    assertWritable: ownership?.assertAgendaWritable,
  });
  const sequences = sequenceSource || noSequences;
  // Phase 8 cutover: under the series flag the open dates are read from the series files,
  // which follow every program edit.
  // A series whose last sync failed reads from the program until a sync succeeds; a sync runs
  // in the lane the date commands run in.
  const syncState = new SeriesSyncState();
  const seriesColumns = seriesModel ? new SeriesColumns({series: seriesModel, occurrences, materializer, syncState, logger}) : null;
  const sync = seriesModel ? new SyncSeriesFromProgram({store, series: seriesModel, occurrences, parametersOf, logger, serialization, state: syncState}) : null;
  const syncSeries = sync ? (ids) => (materializer() === 'series' ? sync.execute(ids) : null) : null;
  const writer = new OccurrenceWriter({store, directory: peopleDirectory, sequenceSource: sequences, clock, logger, seriesColumns});
  const dateChanges = journal && seriesModel ? async (ids) => {
    const aggregate = await seriesModel.get(ids);
    const rows = new Map(Object.entries(aggregate.itemAliases ?? {}).map(([rowId, slug]) => [slug, rowId]));
    return (await journal.dateChanges(ids)).map((record) => dateChangeEntry(record, (itemId) => rows.get(itemId) ?? null));
  } : null;
  // The table marks content a source says is gone (cannot_play), as the daily job logs it.
  // The unplayable check's read deadline runs on the application scheduler.
  const after = scheduler ? (ms, task) => scheduler.after(ms, task) : null;
  // Dual write (Phase 6): each planner read compares its held values with the closed occurrences.
  const heldComparison = new CompareHeldValues({occurrences, logger});
  // Side by side (Phase 8): each planner and screen read resolves its open dates again through the series model.
  const occurrenceComparison = new CompareOccurrences({logger, clock, timezone});
  const service = new AgendaProgramService({store, writer, clock, logger, playability, after, seriesRepository, heldComparison, occurrenceComparison, syncSeries, materializer, dateChanges});
  const migration = new ProgramMigration({store, writer, clock, logger});
  return {store, writer, service, migration, syncSeries, sync};
}

/**
 * The jobs that keep program series written, started only when `enabled` (the
 * household's `agenda.program_jobs`), so a dev backend on a shared data tree
 * writes nothing in the background. Returns { booted, stop, request } or null.
 */
function startProgramJobs({enabled, scheduler, householdId, programRuntime, playability, clock, logger, pathForHousehold, ownership, itemTypes, people, occurrences, closing, resumeCommands, materializer, seriesModel}) {
  if (enabled !== true || !scheduler) {
    logger.info?.('agenda.program.jobs_off', {reason: enabled === true ? 'no scheduler' : 'program_jobs is not on'});
    return null;
  }
  // Housekeeping changes live data, so it runs only where the jobs run.
  const housekeeping = new RunHousekeeping({
    housekeeping: new YamlAgendaHousekeeping({
      pathForHousehold, steps: housekeepingSteps, clock, logger,
      // With no migration guard there is no manifest to keep; otherwise only a guard that settled it at boot lets it go.
      facts: {migrationSettledAtBoot: ownership ? ownership.settledAtBoot === true : true},
      // Steps that change program people write through the store, ask item types about their parameters, and create guests in the directory.
      programStore: programRuntime.store, itemTypes, people, listDigest: contentDigest,
      // The backfill writes closed occurrences through their repository; the Phase 8 step writes series files.
      occurrences, seriesModel,
    }),
    logger,
  });
  const jobs = new ProgramJobs({
    householdId,
    store: programRuntime.store,
    service: programRuntime.service,
    clock,
    logger,
    playability,
    housekeeping,
    closing,
    // Nothing closes until the past is backfilled: catch-up must never lapse a date the backfill would hold.
    closingNeedsStep: backfillClosedOccurrences.id,
    // At boot, before closing, every interrupted series-model op is finished (or ended failed), once the flag is `series`.
    resumeCommands, materializer,
    syncSeries: programRuntime.syncSeries,
  });
  return jobs.start({scheduler});
}

/** Assemble the Agenda-owned parts; the shared launch service is installed by the caller. */
export function createAgendaRuntime({
  configService, peopleDirectory, listCodec, listProjector, consumerRegistry, gaming, logger,
  clock = () => new Date(), ownership, sequenceSource,
  scheduler = null, programJobs = false, playability = null, dataRoot = 'household',
  // The item types' answers about people their old definitions named, for housekeeping (composition root supplies them).
  housekeepingItemTypes = null,
  // The launch context's repository ({repository, retentionMinimumMs}); made from config when not given.
  launches = null,
}) {
  if (!configService || !peopleDirectory || !listCodec || !listProjector || !consumerRegistry || !gaming?.resolveTarget || !gaming?.resolveItemImage || !logger) throw Error('Agenda runtime dependencies required');
  const householdId=configService.getDefaultHouseholdId();
  const pathForHousehold=id=>configService.getHouseholdPath('',id);
  const repository=new YamlAgendaRepository({pathForHousehold,listCodec,lanes:sharedAgendaWriteLanes,assertWritable:ownership?.assertAgendaWritable});
  // Each meeting's own date file (Phase 6): launched, then closed held, skipped or lapsed.
  const occurrences = new YamlOccurrenceRepository({pathForHousehold, assertWritable: ownership?.assertAgendaWritable});
  const serialization = new SeriesSerialization();
  // The series model (Phase 8): `agendas/<series>.yml`, the op journal and the commands over them.
  // Screens and the planner still read the program until the materializer flag says `series`.
  const seriesModel = new YamlSeriesRepository({pathForHousehold, assertWritable: ownership?.assertAgendaWritable});
  const agendaSettings = new YamlAgendaSettings({pathForHousehold, logger});
  const journal = new YamlJournal({pathForHousehold, householdId, clock, logger});
  const applyCommands = new ApplyCommands({series: seriesModel, occurrences, journal, clock, serialization, logger});
  const seriesCommands = {
    // Read from agendas/config.yml as it is now: the cutover step sets it while the app runs.
    materializer: () => agendaSettings.materializer(householdId),
    apply: applyCommands,
    undo: new Undo({series: seriesModel, occurrences, journal, serialization, applyCommands}),
    // An undo is the series' only when its journal knows the op; the planner's own ops are the program's.
    knowsOp: async (opId) => (await journal.find(opId)).length > 0,
    // At the cutover the program still plans the series: only what a date alone has is changed
    // through these commands (Phase 9 moves the rest).
    accepts: dateOwnCommandCheck({series: seriesModel, occurrences}),
    // A date's own change rewrites the written lists at once (sync, then write), so the TV shows it.
    changed: (ids) => programRuntime.service.rewriteLists(ids),
    // The rollback (and its return) as an admin action: synced first when going to series, the
    // setting archived and logged, then every list rewritten at once.
    switchMaterializer: new SwitchMaterializer({
      series: {activeIds: async () => {
        const active = [];
        for (const seriesId of await programRuntime.store.listSeriesIds({householdId})) {
          const found = await programRuntime.store.readSeries({householdId, seriesId});
          if (found?.document?.schema === 'agenda-series/v2' && found.document.status === 'active') active.push(seriesId);
        }
        return active;
      }},
      sync: (ids) => programRuntime.sync.execute(ids),
      settings: {set: (input) => new YamlAgendaHousekeeping({pathForHousehold, steps: [], clock, logger}).setSetting(input)},
      rewrite: (ids) => programRuntime.service.rewriteLists(ids),
      logger,
    }),
  };
  const programRuntime = createProgramRuntime({
    pathForHousehold, peopleDirectory, sequenceSource, clock, logger, ownership, playability, scheduler,
    seriesRepository: repository, occurrences, timezone: configService.getHouseholdTimezone?.(householdId) || undefined,
    seriesModel, materializer: seriesCommands.materializer, parametersOf: (input) => catalog.legacyParameters(input), journal, serialization,
  });
  const markLaunched = new MarkOccurrenceLaunched({occurrences, clock, logger, serialization});
  // Launches live in the launch context's repository, in the container temp dir (Phase 9).
  const launchRuntime = launches ?? createAgendaLaunchRepository({configService, householdId, logger});
  const launchActivity = new LaunchContextActivity({activity: new LaunchActivity({repository: launchRuntime.repository, clock})});
  const schedule = new WrittenListSchedule({store: programRuntime.store});
  const resumeAcross = async ({householdId: id, seriesId}) => {
    if (!await seriesModel.exists({householdId: id, seriesId})) return false;
    return (await seriesModel.get({householdId: id, seriesId})).resumeAcrossOccurrences === true;
  };
  const launchLifetime = new DescribeLaunchLifetime({occurrences, schedule, resumeAcross});
  // A ref names only actions a launch takes: every row launches (a plain row passes its action through).
  const codec=new AgendaLaunchRefCodec({actions: () => LAUNCH_ACTIONS});
  const authorized=viewer=>Boolean(viewer?.participant_id && viewer.householdId===householdId);
  const catalog = new ConsumerRegistryItemTypes({registry: consumerRegistry});
  const authorizeHost = async ({householdId: id, viewer}) => id === householdId && authorized(viewer);
  const launchSource = new ResolveLaunchSource({
    items: new WrittenListItems({repository, programs: programRuntime.service, occurrences}),
    catalog,
    directory: new PeopleDirectoryParticipants({directory: peopleDirectory}),
    resolveTarget: gaming.resolveTarget,
    authorize: authorizeHost,
    logger,
  });
  const contextProvider = new AgendaParticipantContextProvider({
    repository,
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
  const setupResolver=new ParticipantSetupResolver({registry:consumerRegistry});
  const resourceAliases=gaming.resourceAliases ?? ownership?.aliases ?? new AgendaResourceAliases();
  const planning=new AgendaPlanningService({repository,clock,programStore:programRuntime.store,aliases:resourceAliases,logger,householdTimezone:configService.getHouseholdTimezone?.(householdId)});
  const projector=new AgendaMenuProjector({listProjector,codec,resolveTarget:gaming.resolveTarget,catalog,logger});
  const programs={store:programRuntime.store,service:programRuntime.service};
  const resolveHousehold = async ({viewer, seriesId}) => {
    if (!authorized(viewer)) throw Object.assign(Error('Agenda authority required'), {code: 'authorization_denied'});
    ownership?.assertAgendaWritable({householdId, seriesId});
    return householdId;
  };
  // A screen that finds its list missing asks the job; the read itself never writes.
  const requestKeep = (ids) => {
    if (!programRuntime.jobs) {
      logger.warn?.('agenda.screen.keep_unavailable', {seriesId: ids.seriesId, reason: 'program_jobs is not on'});
      return;
    }
    programRuntime.jobs.request(ids);
  };
  const contentAdapter = new AgendaContentAdapter({repository, projector, clock, programs, logger, resolveHousehold, householdId, requestKeep});
  let migration=null;
  if(ownership?.configuration){
    const configuration=ownership.configuration;
    const store=new AgendaMigrationStore({...configuration,repository,ownership,reloadFitness:()=>configService.reloadHouseholdAppConfig(householdId,'fitness')});
    migration=new AgendaMigration({...configuration,store,repository,listCodec,clock,timezone:configService.getHouseholdTimezone(householdId),resolvePerson:person=>peopleDirectory.resolve({householdId,person}),validateActivities:createAgendaActivityValidator({provider:contextProvider,setupResolver})});
  }
  const migrationRouter=createAgendaMigrationRouter({householdId,migration,logger});
  const closing = new CloseDueOccurrences({
    schedule,
    occurrences,
    launchActivity,
    contents: new WrittenListContents({store: programRuntime.store}),
    presentation: new WrittenListPresentation(),
    directory: new PeopleDirectoryParticipants({directory: peopleDirectory}),
    clock,
    events: {publish: (event) => logger.info?.('agenda.event.published', event)},
    logger,
    serialization,
  });
  const jobs = startProgramJobs({
    enabled: programJobs,
    occurrences,
    closing,
    scheduler,
    householdId,
    programRuntime,
    playability,
    clock,
    logger,
    pathForHousehold,
    ownership,
    itemTypes: {...housekeepingItemTypes, rekeyLegacyParameters: (input) => catalog.rekeyLegacyParameters(input), legacyParameters: (input) => catalog.legacyParameters(input)},
    seriesModel,
    people: typeof peopleDirectory.createGuest === 'function' && typeof peopleDirectory.revision === 'function' ? new DirectoryGuests({directory: peopleDirectory}) : null,
    resumeCommands: (ids) => applyCommands.resume(ids),
    materializer: seriesCommands.materializer,
  });
  programRuntime.jobs = jobs;
  // The job's close, for the launch rehearsal (it runs it after a keep pass on a copy).
  programRuntime.closing = closing;
  programRuntime.occurrences = occurrences;
  // Identity asks this before purging a guest; identity never imports Agenda.
  const references = new PersonReferences({store: programRuntime.store});
  const personReferences = ({householdId: id, person}) => references.find({householdId: id, person});
  return {personReferences,migration,migrationRouter,repository,adminRouter:createAdminAgendasRouter({householdId,planning,program:programRuntime.service,programMigration:programRuntime.migration,logger,dataRoot,seriesCommands}),program:programRuntime,contentAdapter,contextProvider,launchRepository:launchRuntime.repository,launchRetentionMinimumMs:launchRuntime.retentionMinimumMs,resourceAliases};
}

export {AgendaResourceAliases};

export {createConfiguredMigrationOwnership} from './adapters/migrationConfiguration.mjs';

export {createContentPlayability} from './adapters/ContentPlayability.mjs';
